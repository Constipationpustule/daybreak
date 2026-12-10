// Moving in from a Chromium browser on this Mac (Chrome, Edge, Brave, Arc, Chromium): its profiles, the logins it keeps
// as cookies, bookmarks, history and extensions. Everything is read from copies of the browser's files; the browser
// itself is never changed. Saved passwords are not read.
const { execFile } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

/** Where the browsers keep their data; tests point this at a folder of their own. */
const SUPPORT = () => process.env.DAYBREAK_IMPORT_ROOT || path.join(os.homedir(), "Library", "Application Support");
const BROWSERS = [
  { name: "Chrome", dir: "Google/Chrome", key: "Chrome Safe Storage" },
  { name: "Edge", dir: "Microsoft Edge", key: "Microsoft Edge Safe Storage" },
  { name: "Brave", dir: "BraveSoftware/Brave-Browser", key: "Brave Safe Storage" },
  { name: "Arc", dir: "Arc/User Data", key: "Arc Safe Storage" },
  { name: "Chromium", dir: "Chromium", key: "Chromium Safe Storage" },
];
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
/** Chromium counts time in microseconds since 1601 (too large for a plain number, so read as a BigInt). */
const big = (stmt) => (stmt.setReadBigInts(true), stmt);
const fromChrome = (t) => {
  const n = Number(t);
  return n > 0 ? Math.round(n / 1000 - 11644473600000) : 0;
};

/** Every profile of every browser found here: { id, browser, name, email }. */
function found() {
  const out = [];
  for (const b of BROWSERS) {
    const root = path.join(SUPPORT(), b.dir);
    const info = readJson(path.join(root, "Local State"))?.profile?.info_cache;
    for (const [dir, p] of Object.entries(info || {})) {
      if (!/^[\w -]+$/.test(dir) || !fs.existsSync(path.join(root, dir))) continue;
      out.push({
        id: `${b.name}/${dir}`,
        browser: b.name,
        name: String(p?.name || dir),
        email: String(p?.user_name || ""),
      });
    }
  }
  return out;
}
/** Browsers whose data is here but that macOS will not let us read (their data is protected): until the user gives
 *  Daybreak Full Disk Access, their profiles cannot be listed. */
function blocked() {
  return BROWSERS.filter((b) => {
    const file = path.join(SUPPORT(), b.dir, "Local State");
    try {
      fs.accessSync(file, fs.constants.R_OK);
      fs.closeSync(fs.openSync(file, "r"));
      return false;
    } catch (e) {
      return e.code === "EPERM" || e.code === "EACCES";
    }
  }).map((b) => b.name);
}
/** The browser and folder of a profile from found(), or null. */
function locate(id) {
  const [name, dir] = String(id).split("/");
  const b = BROWSERS.find((x) => x.name === name);
  if (!b || !/^[\w -]+$/.test(dir || "")) return null;
  const folder = path.join(SUPPORT(), b.dir, dir);
  return fs.existsSync(folder) ? { browser: b, folder } : null;
}

/** Runs `read` on a copy of one of the browser's databases (it may be open in the browser right now). */
function withCopy(file, read) {
  if (!fs.existsSync(file)) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "daybreak-import-"));
  try {
    const db = path.join(tmp, "db");
    fs.copyFileSync(file, db);
    for (const x of ["-wal", "-journal"]) if (fs.existsSync(file + x)) fs.copyFileSync(file + x, db + x);
    const conn = new DatabaseSync(db);
    try {
      return read(conn);
    } finally {
      conn.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function bookmarksOf(folder) {
  const out = [];
  const walk = (n) => {
    if (n?.type === "url" && /^https?:/.test(n.url || "")) {
      out.push({ url: n.url, title: String(n.name || n.url), at: fromChrome(n.date_added) || Date.now() });
    }
    for (const c of Array.isArray(n?.children) ? n.children : []) walk(c);
  };
  for (const r of Object.values(readJson(path.join(folder, "Bookmarks"))?.roots || {})) walk(r);
  return out;
}
function historyOf(folder) {
  return withCopy(path.join(folder, "History"), (db) =>
    big(db.prepare(
      `SELECT url, title, visit_count AS n, last_visit_time AS t FROM urls
       WHERE hidden = 0 AND (url LIKE 'https://%' OR url LIKE 'http://%') ORDER BY last_visit_time DESC LIMIT 3000`,
    )).all().map((r) => ({ url: r.url, title: r.title || "", n: Math.max(1, Number(r.n)), at: fromChrome(r.t) }))) ||
    [];
}

/** The browser's key for its cookies, from the macOS keychain (macOS asks the user first). Null if refused. */
const keyOf = (b) =>
  process.env.DAYBREAK_IMPORT_KEY != null
    ? Promise.resolve(process.env.DAYBREAK_IMPORT_KEY)
    : new Promise((ok) =>
      execFile("/usr/bin/security", ["find-generic-password", "-w", "-s", b.key], { timeout: 120000 }, (e, out) =>
        ok(e ? null : out.trim()))
    );
const SAME_SITE = { "-1": "unspecified", 0: "no_restriction", 1: "lax", 2: "strict" }; // keyed by BigInt as text
/** The browser's cookies, decrypted, as Electron's cookies.set() takes them. Expired ones are left behind. */
function cookiesOf(folder, password) {
  const file = [path.join(folder, "Network", "Cookies"), path.join(folder, "Cookies")].find((f) => fs.existsSync(f));
  if (!file) return [];
  const key = crypto.pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
  return withCopy(file, (db) => {
    // From version 24 on, each value starts with a hash of its domain.
    const hashed = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value) >= 24;
    const cols = new Set(db.prepare("PRAGMA table_info(cookies)").all().map((c) => c.name));
    const now = Date.now() / 1000;
    const out = [];
    for (const r of big(db.prepare("SELECT * FROM cookies")).all()) {
      if (cols.has("top_frame_site_key") && r.top_frame_site_key) continue; // partitioned to one site: not a login
      let value = r.value;
      const enc = Buffer.from(r.encrypted_value || []);
      if (enc.length) {
        if (enc.subarray(0, 3).toString() !== "v10") continue;
        try {
          const d = crypto.createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
          const plain = Buffer.concat([d.update(enc.subarray(3)), d.final()]);
          value = (hashed ? plain.subarray(32) : plain).toString("utf8");
        } catch {
          continue;
        }
      }
      const host = String(r.host_key);
      const c = {
        url: (r.is_secure ? "https://" : "http://") + host.replace(/^\./, "") + (r.path || "/"),
        name: r.name,
        value,
        path: r.path || "/",
        secure: !!r.is_secure,
        httpOnly: !!r.is_httponly,
        sameSite: SAME_SITE[r.samesite] || "unspecified",
      };
      if (host.startsWith(".")) c.domain = host; // otherwise it belongs to that one host, as it did there
      if (!cols.has("has_expires") || r.has_expires) {
        const exp = fromChrome(r.expires_utc) / 1000;
        if (exp && exp < now) continue;
        if (exp) c.expirationDate = exp;
      }
      out.push(c);
    }
    return out;
  }) || [];
}

/** Compares two extension versions ("1.10.2" > "1.9"). */
const newer = (a, b) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  }
  return 0;
};
/** The extensions installed in a profile: { id, dir, enabled }, newest version of each, built-in ones left out. */
function extensionsOf(folder) {
  const root = path.join(folder, "Extensions");
  if (!fs.existsSync(root)) return [];
  const settings = {
    ...readJson(path.join(folder, "Preferences"))?.extensions?.settings,
    ...readJson(path.join(folder, "Secure Preferences"))?.extensions?.settings,
  };
  const out = [];
  for (const id of fs.readdirSync(root)) {
    if (!/^[a-p]{32}$/.test(id)) continue;
    const s = settings[id] || {};
    if (s.location === 5 || s.location === 10) continue; // part of the browser itself
    const versions = fs.readdirSync(path.join(root, id)).filter((v) =>
      fs.existsSync(path.join(root, id, v, "manifest.json"))
    );
    if (!versions.length) continue;
    const v = versions.sort(newer).at(-1);
    const off = s.state === 0 || (Array.isArray(s.disable_reasons) ? s.disable_reasons.length : s.disable_reasons > 0);
    out.push({ id, dir: path.join(root, id, v), enabled: !off });
  }
  return out;
}

/**
 * Reads what was asked for from one profile. `what` picks among cookies, bookmarks, history and extensions.
 * Returns { cookies, bookmarks, history, extensions, noKey } with the items themselves.
 */
async function read(id, what) {
  const at = locate(id);
  if (!at) throw new Error("that profile is no longer there");
  const out = { cookies: [], bookmarks: [], history: [], extensions: [], noKey: false };
  if (what.bookmarks) out.bookmarks = bookmarksOf(at.folder);
  if (what.history) out.history = historyOf(at.folder);
  if (what.extensions) out.extensions = extensionsOf(at.folder);
  if (what.cookies) {
    const password = await keyOf(at.browser);
    if (password == null) out.noKey = true;
    else out.cookies = cookiesOf(at.folder, password);
  }
  return out;
}

module.exports = { found, blocked, read };
