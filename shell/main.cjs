// The browser itself: one window whose tab strip, toolbar, Desk overview and control bar are our own pages (ui/),
// with each tab a WebContentsView underneath. The daemon (src/host.mjs) starts this with a debugging pipe and drives
// Desks through the hidden bridge page, exactly as it drives the extension in the Chrome build.
const {
  app,
  BaseWindow,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  Menu,
  session,
  clipboard,
  nativeImage,
  nativeTheme,
  dialog,
  shell: desktop,
} = require("electron");
const I18N = require("./ui/strings.js");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");

const UI = path.join(__dirname, "ui");
const PRELOAD = path.join(__dirname, "preload.cjs");
// As the browser itself writes them (a space in the path becomes %20), so a page's address can be compared with these.
const fileUrl = (name) => require("node:url").pathToFileURL(path.join(UI, name)).href;
const NEWTAB = fileUrl("newtab.html"),
  WELCOME = fileUrl("welcome.html"),
  HISTORY = fileUrl("history.html"),
  ERRORPAGE = fileUrl("error.html"),
  SETTINGS = fileUrl("settings.html");
const SETTINGS_PRELOAD = path.join(__dirname, "settings-preload.cjs");
const internal = (u) =>
  u.startsWith(WELCOME) || u.startsWith(HISTORY) || u.startsWith(ERRORPAGE) || u.startsWith(SETTINGS);
const enc = (v) => encodeURIComponent(JSON.stringify(v));
const HIDDEN = !!process.env.DAYBREAK_HIDDEN; // tests: never put a window on screen
const TOP = 84, FRAME = 4, BAR = { w: 580, h: 76 }, HOME = 0;
// An agent's page sits inside an even edge, its corners following the window's own (rounder since macOS 26).
const PAGE_RADIUS = process.platform === "darwin" && Number(require("node:os").release().split(".")[0]) >= 25 ? 12 : 6;

app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|daybreak|Daybreak)\/\S+/g, ""); // sites refuse logins from embedded browsers
app.setName("Daybreak");
if (HIDDEN && app.dock) app.dock.hide();
if (process.env.DAYBREAK_PROFILE) app.setPath("userData", process.env.DAYBREAK_PROFILE);
const dataFile = (name) => path.join(app.getPath("userData"), name);
const readJson = (name) => {
  try {
    return JSON.parse(fs.readFileSync(dataFile(name), "utf8"));
  } catch {
    return undefined;
  }
};
const writeJson = (name, value) => {
  try {
    fs.writeFileSync(dataFile(name), JSON.stringify(value), { mode: 0o600 });
  } catch {}
};

let win, shell, bar, bridge, quitting = false;
/** id -> { id, view, wc, space, targetId, title, url, fav, loading, layer } */
const tabs = new Map();
/** key -> { key, name, profile, tabIds, active, look: null | { id, state, name, by }, thumb, pinned, muted } — key 0 is the user's own Desk. */
const spaces = new Map([[HOME, {
  key: HOME,
  name: "Desk",
  profile: "Default",
  tabIds: [],
  active: null,
  look: null,
  thumb: null,
  pinned: true,
  muted: false,
}]]);
let nextSpace = 1, current = HOME, panelOpen = false, panelData = { spaces: [], hint: "" }, panelTimer, order = [];
/** `overlay`: our own page is drawn over the web page for a moment (address suggestions, the downloads list). */
let overlay = false, raised = false, pushTimer;
/** Where the user left the control bar: `x` is its share of the free width, `up` how far it sits above the bottom. */
let barPos = { x: 0.5, up: 0 }, barFrom = null;
const pushSoon = () => {
  if (!pushTimer) {
    pushTimer = setTimeout(() => {
      pushTimer = null;
      push();
    }, 160);
  }
};
// ---- preferences (Settings), kept in ui.json with the bar's place and the search engine ----------------------
const IDLE_CHOICES = [0, 10, 30, 60, 120];
const prefs = {
  lang: "system",
  theme: "system",
  startup: "restore",
  downloadDir: "",
  askDownload: false,
  muteAgents: true,
  idleMinutes: 30,
  still: false,
};
const PREF_OK = {
  lang: (v) => ["system", ...Object.keys(I18N.LANGS)].includes(v),
  theme: (v) => ["system", "light", "dark"].includes(v),
  startup: (v) => ["restore", "newtab"].includes(v),
  downloadDir: (v) => typeof v === "string" && (!v || path.isAbsolute(v)),
  askDownload: (v) => typeof v === "boolean",
  muteAgents: (v) => typeof v === "boolean",
  idleMinutes: (v) => IDLE_CHOICES.includes(v),
  still: (v) => typeof v === "boolean",
};
/** The language we speak: what Settings says, or the system's. Tests (a hidden window) speak English unless told otherwise. */
let LANG = "en", T = I18N.make("en");
const systemLang = () => {
  try {
    return app.getPreferredSystemLanguages()[0] || app.getLocale();
  } catch {
    return "en";
  }
};
function resolveLang() {
  LANG = I18N.pick(process.env.DAYBREAK_LANG || (prefs.lang !== "system" ? prefs.lang : HIDDEN ? "en" : systemLang()));
  T = I18N.make(LANG);
}
const downloadDir = () =>
  process.env.DAYBREAK_DOWNLOADS ||
  (prefs.downloadDir && fs.existsSync(prefs.downloadDir) ? prefs.downloadDir : app.getPath("downloads"));
const tilde = (p) => (p.startsWith(os.homedir()) ? "~" + p.slice(os.homedir().length) : p);
/** Lets the focus guard open a system panel: only ever right after the user asked for one. */
const userAsked = () => {
  try {
    if (process.env.DAYBREAK_SHOW_FILE) fs.writeFileSync(process.env.DAYBREAK_SHOW_FILE, String(Date.now()));
  } catch {}
};

// ---- profiles: each is one set of logins, shared by every Desk that uses it ------------
const PALETTE = ["#5b7cfa", "#e5484d", "#12a594", "#f76b15", "#8e4ec6", "#d6409f", "#3e9b4f", "#978365"];
let profiles = [{ id: "Default", name: "Personal", color: PALETTE[0] }];
const sessions = new Map();
const profileOf = (id) => profiles.find((p) => p.id === id) || profiles[0];
const findProfile = (
  want,
) => (want == null
  ? profiles[0]
  : profiles.find((p) => p.id === want) || profiles.find((p) => p.name.toLowerCase() === String(want).toLowerCase()));
const saveProfiles = () => writeJson("profiles.json", profiles);
function sessionOf(id) {
  const p = profileOf(id);
  let s = sessions.get(p.id);
  if (!s) {
    s = p.id === "Default" ? session.defaultSession : session.fromPartition("persist:profile-" + p.id);
    sessions.set(p.id, s);
    // Nothing may open a system panel over the user's work, and a page gets no device access just by asking.
    s.on("will-download", (_, item, from) => {
      const dir = downloadDir();
      const { name, ext } = path.parse(item.getFilename());
      let file = path.join(dir, name + ext);
      for (let i = 1; fs.existsSync(file); i++) file = path.join(dir, `${name} (${i})${ext}`);
      // The user's own download may ask where to go (Settings); an agent's never opens a panel.
      const tab = tabs.get(from?.id);
      const sp = tab && spaces.get(tab.space);
      const mine = !!sp && !sp.muted && !sp.look;
      if (prefs.askDownload && mine && !HIDDEN) {
        userAsked();
        item.setSaveDialogOptions({ defaultPath: file });
      } else item.setSavePath(file);
      const d = {
        id: ++downloadSeq,
        name: path.basename(file),
        file,
        got: 0,
        total: item.getTotalBytes(),
        state: "going",
      };
      downloads.unshift(d);
      downloads.length = Math.min(downloads.length, 8);
      downloadItems.set(d.id, item);
      item.on("updated", () => {
        d.got = item.getReceivedBytes();
        d.total = item.getTotalBytes();
        const to = item.getSavePath();
        if (to && to !== d.file) {
          d.file = to;
          d.name = path.basename(to);
        }
        pushSoon();
      });
      item.once("done", (_, state) => {
        d.state = state === "completed" ? "done" : state === "cancelled" ? "cancelled" : "failed";
        d.got = item.getReceivedBytes();
        downloadItems.delete(d.id);
        push();
      });
      push();
    });
    s.setPermissionRequestHandler(permit);
    s.setPermissionCheckHandler((_, permission, origin) => {
      if (ALLOWED.has(permission)) return true;
      let o = "";
      try {
        o = new URL(origin).origin;
      } catch {}
      return ASKED.has(permission) && perms.get(`${p.id} ${o} ${permission}`) === "allow";
    });
  }
  return s;
}
// ---- what a site may use ---------------------------------------------------------------
// Harmless things are simply allowed. Camera, microphone, location and notifications are asked for, once per site and
// profile, and only on a page the user is looking at in a Desk of their own: an agent's page never gets them.
const ALLOWED = new Set(["fullscreen", "pointerLock", "clipboard-sanitized-write"]),
  ASKED = new Set(["media", "geolocation", "notifications"]);
const perms = new Map();
let asking = null, askSeq = 0;
function permit(wc, permission, done, details = {}) {
  if (ALLOWED.has(permission)) return done(true);
  if (!ASKED.has(permission)) return done(false);
  const t = tabs.get(wc?.id);
  const sp = t && spaces.get(t.space);
  let origin = "";
  try {
    origin = new URL(details.requestingUrl || wc.getURL()).origin;
  } catch {}
  if (!t || !sp || sp.muted || sp.look || !/^https:|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin)) {
    return done(false);
  }
  const key = `${sp.profile} ${origin} ${permission}`;
  const had = perms.get(key);
  if (had) return done(had === "allow");
  if (t.space !== current || sp.active !== t.id || panelOpen || asking) return done(false);
  const kinds = details.mediaTypes || [];
  const what = permission === "media"
    ? (kinds.includes("video") ? (kinds.includes("audio") ? "camera_mic" : "camera") : "mic")
    : permission === "geolocation"
    ? "location"
    : "notifications";
  const id = ++askSeq;
  asking = { id, key, origin, what, done, timer: setTimeout(() => answer(id, null), 30000) };
  push();
}
/** `yes` true or false is remembered for the site; null (dismissed, or the user moved on) is a no for this once. */
function answer(id, yes) {
  const a = asking;
  if (!a || a.id !== id) return;
  asking = null;
  clearTimeout(a.timer);
  if (yes !== null) {
    perms.set(a.key, yes ? "allow" : "block");
    if (!HIDDEN) writeJson("perms.json", [...perms]);
  }
  a.done(yes === true);
  push();
}
/** What has been downloaded since the browser started, newest first, for the list in the toolbar. */
const downloads = [];
const downloadItems = new Map();
let downloadSeq = 0;
const usedBy = (id) => [...spaces.values()].filter((s) => s.profile === id).length;
function addProfile(name) {
  const base = String(name || "").trim().slice(0, 40) || "Profile";
  let n = base;
  for (let i = 2; profiles.some((p) => p.name.toLowerCase() === n.toLowerCase()); i++) n = `${base} ${i}`;
  const p = { id: crypto.randomBytes(5).toString("hex"), name: n, color: PALETTE[profiles.length % PALETTE.length] };
  profiles.push(p);
  saveProfiles();
  push();
  return p;
}
async function removeProfile(id) {
  const p = profiles.find((x) => x.id === id);
  if (!p || p.id === "Default") throw new Error(T("cannotDelete"));
  if (usedBy(id)) throw new Error(T("closeSpacesFirst"));
  await sessionOf(id).clearStorageData().catch(() => {});
  sessions.delete(id);
  profiles = profiles.filter((x) => x.id !== id);
  saveProfiles();
  push();
  return true;
}

// ---- talking to the daemon -----------------------------------------------------
let changedTimer;
const host = (msg) => {
  if (bridge && !bridge.isDestroyed()) bridge.webContents.send("host", msg);
};
const changed = () => {
  clearTimeout(changedTimer);
  changedTimer = setTimeout(() => host({ type: "changed" }), 80);
  remember();
};

// ---- the user's own tabs come back after a restart ---------------------------------
let saveTimer;
const skillInstalled = () => fs.existsSync(path.join(os.homedir(), ".agents", "skills", "daybreak", "SKILL.md"));
const welcomeUrl = () => WELCOME + "#" + enc({ skillInstalled: skillInstalled(), lang: LANG, still: prefs.still });
function remember() {
  if (HIDDEN || quitting) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (quitting) return;
    const home = spaces.get(HOME);
    const list = home.tabIds.map((id) => tabs.get(id)).filter((t) => /^https?:/.test(t?.url || ""));
    if (!list.length) return; // never forget everything because the last page happened to be closing
    writeJson("tabs.json", {
      urls: list.map((t) => t.url),
      titles: list.map((t) => t.title || ""),
      active: list.findIndex((t) => t.id === home.active),
    });
  }, 500);
}
async function restore() {
  const saved = readJson("tabs.json");
  const urls = HIDDEN || prefs.startup === "newtab"
    ? []
    : (saved?.urls || []).filter((u) => typeof u === "string" && /^https?:/.test(u)).slice(0, 40);
  // Just installed: `daybreak install` leaves a note, and the browser opens on the welcome page, once.
  let welcome = null;
  const note = process.env.DAYBREAK_WELCOME;
  if (note && !HIDDEN) {
    try {
      welcome = JSON.parse(fs.readFileSync(note, "utf8"));
    } catch {}
    fs.rmSync(note, { force: true });
  }
  const first = welcome ? welcomeUrl() : null;
  if (!urls.length) return void (await addTab(HOME, first || newTabUrl("Default")));
  // Only the tab that will be on screen loads now; the others load when first chosen, so many tabs cost nothing at start.
  const want = Math.max(0, Math.min(urls.length - 1, saved.active | 0));
  const titles = Array.isArray(saved.titles) && saved.titles.length === saved.urls.length ? saved.titles : [];
  const made = [];
  for (const [i, u] of urls.entries()) {
    made.push(
      await addTab(HOME, i === want ? u : null, {
        activate: false,
        lazy: i === want ? undefined : { url: u, title: titles[i] },
      }),
    );
  }
  spaces.get(HOME).active = (made[saved.active] || made[0]).id;
  layout();
  push();
  if (first) await addTab(HOME, first);
}

// ---- the sites the user goes to most, for the new tab page -----------------------------
let visits = {};
let visitTimer;
function visited(t) {
  const s = spaces.get(t.space);
  if (!s || s.muted || !/^https?:/.test(t.url)) return; // only the user's own browsing counts
  let u;
  try {
    u = new URL(t.url);
  } catch {
    return;
  }
  const key = s.profile + " " + u.host;
  const v = (visits[key] ||= { profile: s.profile, host: u.host, n: 0 });
  v.n++;
  v.url = u.origin + "/";
  v.title = t.title || u.host;
  v.fav = t.favUrl || v.fav || "";
  v.at = Date.now();
  const hk = s.profile + " " + t.url;
  const h = history.get(hk) || { profile: s.profile, url: t.url, n: 0 };
  h.n++;
  h.title = t.title || h.title || "";
  h.fav = t.favUrl || h.fav || "";
  h.at = Date.now();
  history.delete(hk);
  history.set(hk, h);
  if (history.size > 3000) history.delete(history.keys().next().value);
  clearTimeout(visitTimer);
  visitTimer = setTimeout(() => {
    if (!HIDDEN) {
      writeJson("visits.json", visits);
      writeJson("history.json", [...history.values()]);
    }
  }, 2000);
}
// ---- the address field's suggestions: open tabs first, then pages the user has been to -------------
/** Pages the user has opened, per profile, oldest first. Agents' pages are never added. */
const history = new Map();
const bare = (u) => String(u).replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
function suggest(text) {
  const typed = String(text || "").trim();
  const q = bare(typed).toLowerCase();
  const s = spaces.get(current);
  if (!q || !s) return { q: text, items: [], complete: "" };
  const items = [];
  const seen = new Set();
  const hit = (u, title) => bare(u).toLowerCase().includes(q) || (title || "").toLowerCase().includes(q);
  for (const sp of spaces.values()) {
    if (sp.profile !== s.profile || (sp.look && sp.look.state === "agent")) continue; // an agent's page is not a place to jump into
    for (const id of sp.tabIds) {
      const t = tabs.get(id);
      if (!t || t.id === s.active || !/^https?:/.test(t.url) || seen.has(t.url) || !hit(t.url, t.title)) continue;
      seen.add(t.url);
      if (items.length < 2) {
        items.push({
          kind: "tab",
          key: sp.key,
          id: t.id,
          url: t.url,
          title: t.title,
          fav: t.fav,
          where: sp.key === current ? "" : sp.look?.name || sp.name,
        });
      }
    }
  }
  const scored = [];
  for (const h of [...[...bookmarks.values()].map((b) => ({ ...b, n: 12, mark: true })), ...history.values()]) {
    if (h.profile !== s.profile || seen.has(h.url)) continue;
    if (h.mark) seen.add(h.url);
    const b = bare(h.url).toLowerCase();
    const rank = b.startsWith(q) ? 3 : b.includes("." + q) || b.includes("/" + q) ? 2 : hit(h.url, h.title) ? 1 : 0;
    if (!rank) continue;
    scored.push([
      rank * 1000 + Math.min(h.n, 40) * 5 - Math.min(300, (Date.now() - h.at) / 864e5) - b.length / 40,
      h,
      rank,
    ]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  for (const [, h] of scored.slice(0, 6 - items.length)) {
    items.push({ kind: "history", url: h.url, title: h.title, fav: iconData.get(h.fav) || "", mark: !!h.mark });
  }
  // What the field can finish for the user as they type: the best page that starts with it.
  const top = scored[0];
  const full = top && top[2] === 3 && !/\s/.test(typed) ? bare(top[1].url) : "";
  const site = full.split("/")[0];
  const complete = site.toLowerCase().startsWith(q) ? site : full;
  return { q: text, items, complete };
}
function newTabUrl(profile) {
  const p = profileOf(profile);
  const top = Object.values(visits).filter((v) => v.profile === p.id).sort((a, b) => b.n - a.n || b.at - a.at).slice(
    0,
    12,
  ).map(({ url, title, host, fav }) => ({ url, title, host, fav }));
  const site = (u) => {
    try {
      return new URL(u).host;
    } catch {
      return "";
    }
  };
  const marks = [...bookmarks.values()].filter((b) => b.profile === p.id).slice(-12).reverse().map((
    { url, title, fav },
  ) => ({ url, title, host: site(url), fav }));
  return NEWTAB + "#" +
    enc({ profile: p.name, color: p.color, top, marks, search: ENGINES[engine], lang: LANG, still: prefs.still });
}
// ---- bookmarks, history as a page, and which search engine -------------------------------------------
const bookmarks = new Map();
const ENGINES = {
  Bing: "https://www.bing.com/search?q=",
  Google: "https://www.google.com/search?q=",
  DuckDuckGo: "https://duckduckgo.com/?q=",
  Baidu: "https://www.baidu.com/s?wd=",
};
let engine = "Bing";
const saveUi = () => {
  if (!HIDDEN) writeJson("ui.json", { barPos, engine, ...prefs });
};
const markKey = (t) => {
  const s = t && spaces.get(t.space);
  return s && /^https?:/.test(t.url || "") ? s.profile + " " + t.url : null;
};
const historyUrl = (profile) =>
  HISTORY + "#" +
  enc({
    lang: LANG,
    still: prefs.still,
    items: [...history.values()].filter((h) => h.profile === profile).slice(-500).reverse().map((
      { url, title, at },
    ) => ({ url, title, at })),
  });
/** The history page has no powers of its own: it asks by changing the part of its address after "#!", and is then shown again. */
function command(t, u) {
  const i = u.indexOf("#!");
  if (i < 0 || !u.startsWith(HISTORY)) return false;
  const s = spaces.get(t.space);
  if (!s || s.look || s.muted) return true;
  let c = "";
  try {
    c = decodeURIComponent(u.slice(i + 2));
  } catch {}
  if (c === "clear") { for (const [k, h] of history) if (h.profile === s.profile) history.delete(k); }
  else if (c.startsWith("del=")) history.delete(s.profile + " " + c.slice(4));
  if (!HIDDEN) writeJson("history.json", [...history.values()]);
  t.wc.loadURL(historyUrl(s.profile)).catch(() => {});
  return true;
}

// ---- site icons --------------------------------------------------------------------
// Fetched here, with the tab's own logins, and handed to the interface as small pictures: a site that refuses
// requests from elsewhere, or only answers when signed in, still gets its icon.
const icons = new Map();
const iconData = new Map();
async function fetchIcon(ses, u) {
  if (u.startsWith("data:image/")) return u.length < 60000 ? u : null;
  try {
    const r = await ses.fetch(u, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (/html|json|text\/plain/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 400000) return null;
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      return "data:image/png;base64," +
        (Math.max(img.getSize().width, img.getSize().height) > 64 ? img.resize({ width: 64, quality: "best" }) : img)
          .toPNG().toString("base64");
    }
    if (buf.length > 60000) return null;
    const head = buf.subarray(0, 300).toString("latin1");
    const mime = /^image\//.test(type)
      ? type
      : /<svg|<\?xml/i.test(head)
      ? "image/svg+xml"
      : buf[0] === 0 && buf[1] === 0 && buf[2] === 1
      ? "image/x-icon"
      : null;
    return mime ? `data:${mime};base64,${buf.toString("base64")}` : null;
  } catch {
    return null;
  }
}
async function loadIcon(t, urls) {
  const page = t.url;
  let origin;
  try {
    origin = new URL(page).origin;
  } catch {
    return;
  }
  if (!/^https?:/.test(origin)) return;
  const ses = sessionOf(spaces.get(t.space)?.profile);
  for (const u of [...urls.filter((x) => /^(https?:|data:image\/)/.test(x)), origin + "/favicon.ico"]) {
    let d = icons.get(u);
    if (d === undefined) {
      d = fetchIcon(ses, u);
      if (icons.size > 500) {
        const old = icons.keys().next().value;
        icons.delete(old);
        iconData.delete(old);
      }
      icons.set(u, d);
      d.then((v) => {
        if (v && icons.has(u)) iconData.set(u, v);
      });
    }
    d = await d;
    if (!d) continue;
    if (tabs.has(t.id) && t.url.startsWith(origin)) {
      t.fav = d;
      t.favUrl = /^https?:/.test(u) ? u : "";
      push();
    }
    return;
  }
}

// ---- tabs ----------------------------------------------------------------------
const isNewTab = (u) => u.startsWith(NEWTAB) || u === "about:blank";
const shownUrl = (u) => (isNewTab(u) || internal(u) ? "" : u);
function toUrl(text, profile) {
  const t = String(text).trim();
  if (!t) return newTabUrl(profile);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^(about|data|file|view-source):/i.test(t)) return t;
  if (
    !/\s/.test(t) &&
    (/^localhost(:\d+)?(\/|$)/.test(t) || /^[^/]+\.[a-z0-9-]{2,}(:\d+)?(\/|$)/i.test(t) ||
      /^\d+\.\d+\.\d+\.\d+/.test(t))
  ) return (/^(localhost|\d)/.test(t) ? "http://" : "https://") + t;
  return ENGINES[engine] + encodeURIComponent(t);
}
async function targetOf(wc) {
  try {
    wc.debugger.attach("1.3");
    return (await wc.debugger.sendCommand("Target.getTargetInfo")).targetInfo.targetId;
  } catch {
    return undefined;
  } finally {
    try {
      wc.debugger.detach();
    } catch {}
  }
}
/** Add a tab to a Desk. `adopt` is a page the browser already made for a popup. */
async function addTab(spaceKey, url, { activate = true, adopt, lazy, settings } = {}) {
  const s = spaces.get(spaceKey);
  if (!s) throw new Error("no such Desk");
  if (settings && (s.muted || s.look)) throw new Error("not in an agent's Desk");
  const view = new WebContentsView(
    adopt ? { webContents: adopt } : {
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        session: sessionOf(s.profile),
        ...(settings && { preload: SETTINGS_PRELOAD }),
      },
    },
  );
  const wc = view.webContents;
  const t = { id: wc.id, view, wc, space: spaceKey, title: "", url: "", fav: "", loading: false, layer: "under" };
  tabs.set(t.id, t);
  s.tabIds.push(t.id);
  view.setVisible(false);
  view.setBackgroundColor("#ffffff");
  if (s.muted && prefs.muteAgents) wc.setAudioMuted(true); // an agent's pages make no sound (unless Settings say otherwise)
  if (win) win.contentView.addChildView(view, 0);
  const touch = () => {
    t.url = wc.getURL();
    t.title = wc.getTitle();
    const sp = spaces.get(t.space);
    if (sp) sp.at = Date.now();
    push();
    changed();
  };
  wc.on("page-title-updated", touch);
  wc.on("did-navigate", () => {
    let a, b;
    try {
      a = new URL(t.url).origin;
      b = new URL(wc.getURL()).origin;
    } catch {}
    if (a !== b) {
      t.fav = "";
      t.favUrl = "";
    }
    touch();
  });
  wc.on("did-navigate-in-page", (_, u) => {
    if (!command(t, u)) touch();
  });
  wc.on("page-favicon-updated", (_, list) => {
    t.url = wc.getURL();
    loadIcon(t, list);
  });
  wc.on("did-start-loading", () => {
    t.loading = true;
    push();
  });
  wc.on("did-stop-loading", () => {
    t.loading = false;
    touch();
    if (!t.fav) loadIcon(t, []);
    visited(t);
  });
  wc.on("found-in-page", (_, r) => {
    if (shell && !shell.webContents.isDestroyed() && activeTab() === t) {
      shell.webContents.send("found", { at: r.activeMatchOrdinal, of: r.matches });
    }
  });
  wc.on("did-navigate", () => {
    if (!wc.getURL().startsWith(ERRORPAGE)) t.failed = null;
  });
  // A page that cannot be reached gets a page of ours saying so, with the address still in the field (the user's own tabs only:
  // an agent sees the failure itself).
  wc.on("did-fail-load", (_, code, desc, link, main) => {
    const sp = spaces.get(t.space);
    if (!main || code === -3 || !sp || sp.muted || sp.look || !/^https?:/.test(link || "")) return;
    t.failed = { url: link, code, desc };
    wc.loadURL(ERRORPAGE + "#" + enc({ ...t.failed, lang: LANG })).catch(() => {});
  });
  wc.on("audio-state-changed", () => push());
  // A video (or anything else) going full screen takes the whole window, and gives it back after.
  wc.on("enter-html-full-screen", () => {
    t.full = true;
    if (!HIDDEN && win && !win.isFullScreen()) {
      t.madeFull = true;
      win.setFullScreen(true);
    }
    layout();
  });
  wc.on("leave-html-full-screen", () => {
    t.full = false;
    if (t.madeFull) {
      t.madeFull = false;
      if (win && win.isFullScreen()) win.setFullScreen(false);
    }
    layout();
  });
  wc.on("destroyed", () => dropTab(t.id));
  wc.setWindowOpenHandler(() => ({
    action: "allow",
    createWindow: (options) => {
      addTab(spaces.has(t.space) ? t.space : HOME, null, { adopt: options.webContents }).catch(() => {});
      return options.webContents;
    },
  }));
  wc.on("context-menu", (_, p) => pageMenu(t, p));
  // The settings page has powers no website may have, so its tab shows that page and nothing else.
  if (settings) {
    t.settings = true;
    const lock = (e, u) => {
      if (!String(u).startsWith(SETTINGS)) e.preventDefault();
    };
    wc.on("will-navigate", lock);
    wc.on("will-redirect", lock);
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
  }
  t.targetId = await targetOf(wc);
  if (lazy) {
    t.pending = lazy.url;
    t.url = lazy.url;
    t.title = lazy.title || lazy.url;
  } else if (!adopt && url) wc.loadURL(url).catch(() => {});
  rest(t);
  if (activate || s.active == null) s.active = t.id;
  layout();
  push();
  changed();
  return t;
}
/** The user's background tabs may rest (their timers slow down); a page an agent is working in never does. */
function rest(t) {
  const s = spaces.get(t.space);
  const busy = !!s && (s.muted || s.look?.state === "agent");
  if (t.busy === busy || t.wc.isDestroyed()) return;
  t.busy = busy;
  t.wc.setBackgroundThrottling(!busy);
}
function dropTab(id) {
  const t = tabs.get(id);
  if (!t) return;
  tabs.delete(id);
  const s = spaces.get(t.space);
  if (s) {
    const i = s.tabIds.indexOf(id);
    s.tabIds.splice(i, 1);
    // The user's own pages can be brought back (⌘⇧T); an agent's cannot.
    if (!s.muted && !s.look && /^https?:/.test(t.url || "")) {
      closed.push({ space: s.key, profile: s.profile, url: t.url, index: i });
      if (closed.length > 25) closed.shift();
    }
    if (s.active === id) s.active = s.tabIds[Math.min(i, s.tabIds.length - 1)] ?? null;
    if (!s.tabIds.length) {
      if (s.key === HOME) { if (!quitting) addTab(HOME, newTabUrl("Default")).catch(() => {}); }
      else {
        spaces.delete(s.key);
        if (current === s.key) current = HOME;
      }
    }
  }
  try {
    if (win && !win.isDestroyed()) win.contentView.removeChildView(t.view);
  } catch {}
  layout();
  push();
  changed();
}
const closed = [];
function closeTab(id) {
  const t = tabs.get(id);
  if (t && !t.wc.isDestroyed()) t.wc.close({ waitForBeforeUnload: false });
}
function moveTab(t, key) {
  const from = spaces.get(t.space), to = spaces.get(key);
  if (!to || from === to || from.profile !== to.profile) return; // a page cannot change logins
  from.tabIds.splice(from.tabIds.indexOf(t.id), 1);
  if (from.active === t.id) from.active = from.tabIds.at(-1) ?? null;
  to.tabIds.push(t.id);
  to.active ??= t.id;
  t.space = key;
  if (!from.tabIds.length) {
    if (from.key === HOME) addTab(HOME, newTabUrl("Default")).catch(() => {});
    else {
      spaces.delete(from.key);
      if (current === from.key) current = key;
    }
  }
}
const addSpace = (name, profile = "Default") => {
  const s = {
    key: nextSpace++,
    at: Date.now(),
    name,
    profile: profileOf(profile).id,
    tabIds: [],
    active: null,
    look: null,
    thumb: null,
    pinned: false,
    muted: false,
  };
  spaces.set(s.key, s);
  return s;
};
const activeTab = () => tabs.get(spaces.get(current)?.active);

// ---- what the window shows -------------------------------------------------------
function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const s = spaces.get(current);
  const look = s?.look && s.look.state !== "done" ? s.look : null;
  shell.setBounds({ x: 0, y: 0, width: w, height: h });
  for (const t of tabs.values()) {
    // A page an agent is working on out of sight must still be a real, drawn page with a real size (a hidden view has
    // no viewport at all), so it stays in place underneath our own interface. Other background tabs are simply hidden.
    const own = spaces.get(t.space)?.look;
    const e = own && own.state !== "done" ? FRAME : 0;
    const on = !panelOpen && t.space === current && s.active === t.id;
    const working = own?.state === "agent";
    const full = on && t.full;
    if (on && t.pending) {
      const u = t.pending;
      t.pending = null;
      t.wc.loadURL(u).catch(() => {});
    }
    t.view.setBounds(
      full
        ? { x: 0, y: 0, width: w, height: h }
        : { x: e, y: TOP + e, width: Math.max(1, w - 2 * e), height: Math.max(1, h - TOP - 2 * e) },
    );
    t.view.setBorderRadius(e && !full ? PAGE_RADIUS : 0);
    const layer = on ? "over" : "under";
    if (t.layer !== layer) {
      t.layer = layer;
      raised = false;
      if (on) {
        win.contentView.addChildView(t.view);
        win.contentView.addChildView(bar);
      } else win.contentView.addChildView(t.view, 0);
    }
    t.view.setVisible(on || working || !!t.keep);
  }
  const showBar = !panelOpen && !!look && !activeTab()?.full;
  if (showBar) bar.setBounds(barBounds(w, h));
  bar.setVisible(showBar);
  // Suggestions and lists hang below the toolbar, over the page: for that moment our own page is the top layer
  // (it is see-through there). Otherwise the page is on top, so it gets the mouse.
  if (overlay && !panelOpen) {
    if (!raised) {
      raised = true;
      win.contentView.addChildView(shell);
    }
  } else if (raised) {
    raised = false;
    for (const t of tabs.values()) t.layer = null;
    return layout();
  }
}
function barBounds(w, h) {
  const free = Math.max(0, w - BAR.w), low = h - BAR.h - 2 - FRAME, high = Math.min(low, TOP + 6);
  return {
    x: Math.round(free * Math.min(1, Math.max(0, barPos.x))),
    y: Math.round(Math.max(high, low - Math.max(0, barPos.up))),
    width: BAR.w,
    height: BAR.h,
  };
}
const sound = (t) => {
  if (t.wc.isDestroyed() || spaces.get(t.space)?.muted) return "";
  return t.wc.isAudioMuted()
    ? (t.wc.isCurrentlyAudible() || t.hushed ? "muted" : "")
    : t.wc.isCurrentlyAudible()
    ? "on"
    : "";
};
const tabInfo = (t) => ({
  id: t.id,
  title: shownUrl(t.url) || !isNewTab(t.url) ? t.title || t.url : T("newTab"),
  url: t.failed && t.url.startsWith(ERRORPAGE) ? t.failed.url : shownUrl(t.url),
  fav: t.fav,
  loading: t.loading,
  sound: sound(t),
});
const profileInfo = (id) => {
  const p = profileOf(id);
  return { id: p.id, name: p.name, color: p.color };
};
/** The pictures the interface already has, so each is sent to it once. */
const shotsSent = new Map();
function shotFor(key, shot) {
  if (shotsSent.get(key) === shot) return undefined;
  shotsSent.set(key, shot);
  return shot;
}
function cards() {
  const core = new Map((panelData.spaces || []).map((x) => [x.id, x]));
  const all = [...spaces.values()];
  const at = (s) => (order.indexOf(s.key) + 1) || 1e6 + s.key;
  all.sort((a, b) => at(a) - at(b));
  return all.map((s) => {
    const t = tabs.get(s.active) || tabs.get(s.tabIds[0]);
    const c = s.look && core.get(s.look.id);
    return {
      key: s.key,
      name: s.look?.name || s.name,
      state: s.look?.state || null,
      by: s.look?.by || "user",
      status: c?.status || "",
      profile: profileInfo(s.profile),
      current: s.key === current,
      pinned: s.pinned,
      home: s.key === HOME,
      at: s.at,
      shot: shotFor(s.key, c?.thumb || s.thumb || null),
      title: t ? tabInfo(t).title : "",
      url: t ? shownUrl(t.url) : "",
      fav: t?.fav || "",
      tabs: s.tabIds.map((id) => tabInfo(tabs.get(id))),
      active: s.active,
    };
  });
}
const counts = () => {
  const c = { agent: 0, wait: 0, done: 0 };
  for (const s of spaces.values()) {
    const k = s.look?.state;
    if (k === "done" && s.look.by !== "agent") continue;
    if (k in c) c[k]++;
  }
  return c;
};
let pushQueued = false;
function push() {
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    pushNow();
  });
}
function pushNow() {
  if (!shell || shell.webContents.isDestroyed()) return;
  const s = spaces.get(current) || spaces.get(HOME);
  const t = tabs.get(s.active);
  shell.webContents.send("state", {
    space: { key: s.key, name: s.look?.name || s.name, look: s.look, profile: profileInfo(s.profile) },
    tabs: s.tabIds.map((id) => tabInfo(tabs.get(id))),
    active: s.active,
    nav: { back: !!t && t.wc.navigationHistory.canGoBack(), forward: !!t && t.wc.navigationHistory.canGoForward() },
    counts: counts(),
    count: spaces.size,
    profiles: profiles.map((p) => ({ ...p, isDefault: p.id === "Default", spaces: usedBy(p.id) })),
    palette: PALETTE,
    radius: PAGE_RADIUS,
    lang: LANG,
    still: prefs.still,
    canStar: !!markKey(t),
    starred: !!markKey(t) && bookmarks.has(markKey(t)),
    engine,
    ask: asking && { id: asking.id, origin: asking.origin, what: asking.what },
    over: overlay && raised && !!win && win.contentView.children.at(-1) === shell,
    downloads: downloads.map(({ id, name, got, total, state }) => ({ id, name, got, total, state })),
    panel: panelOpen ? { cards: cards(), hint: panelData.hint || "" } : null,
    mac: process.platform === "darwin",
  });
  if (bar && !bar.webContents.isDestroyed()) {
    bar.webContents.send("state", { look: s.look, moved: barPos.x !== 0.5 || barPos.up !== 0, still: prefs.still });
  }
}
/** A picture of the page on screen, for its card. Nothing waits for it: the page stays drawn (under our own
 *  interface) until the picture is taken, and the card shows it when it arrives. */
function snap() {
  const t = activeTab();
  if (!t || panelOpen || t.keep) return;
  t.keep = true;
  return t.wc.capturePage().then((img) => {
    if (!img.isEmpty() && spaces.has(t.space)) {
      spaces.get(t.space).thumb = "data:image/jpeg;base64," +
        img.resize({ width: 760, quality: "good" }).toJPEG(74).toString("base64");
    }
  })
    .catch(() => {}).finally(() => {
      t.keep = false;
      layout();
      if (panelOpen) push();
    });
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let panelMoving = false, panelPending = false;
/** `instant` when our own page has already played its way out (a card growing into the page). */
async function setPanel(on, instant) {
  if (on === panelOpen || panelMoving) return;
  // Opening: first a picture of the page (a moment at most), so the overview can open with the page drawing back into its card.
  if (on) {
    panelMoving = true;
    await Promise.race([snap(), pause(180)]);
    panelMoving = false;
  } else if (!instant) {
    panelMoving = true;
    shell.webContents.send("panelLeaving");
    await pause(170);
    panelMoving = false;
  }
  panelOpen = on;
  overlay = false;
  clearInterval(panelTimer);
  if (asking) answer(asking.id, null);
  if (on) {
    host({ type: "panel" });
    panelTimer = setInterval(() => host({ type: "panel" }), 2500);
    shell.webContents.focus();
  }
  // The page stays in front until our own page has drawn the overview (it says so), so there is never an empty frame between them.
  if (on && !HIDDEN) {
    panelPending = true;
    push();
    setTimeout(() => act.panelShown(), 260);
    return;
  }
  layout();
  push();
  if (!on) activeTab()?.wc.focus();
}
async function switchTo(key) {
  if (!spaces.has(key)) return;
  if (key !== current) snap();
  current = key;
  layout();
  push();
}
/** Only ever on the user's request: the focus guard lets the app come forward while this file is fresh. */
function showWindow() {
  if (HIDDEN || !win) return;
  try {
    if (process.env.DAYBREAK_SHOW_FILE) fs.writeFileSync(process.env.DAYBREAK_SHOW_FILE, String(Date.now()));
  } catch {}
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
}
const manageProfiles = async () => {
  await setPanel(true);
  shell.webContents.send("openProfiles");
};

// ---- what the daemon may ask for (the same calls the Chrome extension answers) ------
const api = {
  async create(title, focused = false, profileId) {
    const p = findProfile(profileId);
    if (!p) throw new Error("no such profile");
    const s = addSpace(title, p.id);
    s.muted = !focused;
    const t = await addTab(s.key, focused ? newTabUrl(p.id) : "about:blank");
    if (focused) {
      await switchTo(s.key);
      await setPanel(false);
      showWindow();
      shell.webContents.focus();
      shell.webContents.send("focusAddress");
    }
    return { groupId: s.key, tabId: t.id, profileId: p.id, profileName: p.name };
  },
  async adopt(tabId) {
    const t = tabs.get(tabId);
    if (!t) throw new Error("no such tab");
    if (t.settings || internal(t.wc.getURL())) throw new Error("this page cannot be given to an agent");
    if (isNewTab(t.wc.getURL())) t.wc.loadURL("about:blank").catch(() => {}); // the start page lists the user's sites
    const p = profileOf(spaces.get(t.space).profile);
    const s = addSpace((t.title || "Tab").slice(0, 40), p.id);
    const here = t.space === current && spaces.get(current).active === t.id;
    moveTab(t, s.key);
    if (here) current = s.key;
    layout();
    push();
    return { groupId: s.key, title: t.title || "Tab", profileId: p.id, profileName: p.name };
  },
  async createTab(groupId, url) {
    return (await addTab(groupId, url)).id;
  },
  async join(tabIds, groupId) {
    for (const id of tabIds) {
      const t = tabs.get(id);
      if (t) moveTab(t, groupId);
    }
    layout();
    push();
    return true;
  },
  async close(tabIds) {
    for (const id of tabIds) closeTab(id);
    return true;
  },
  async reveal(tabId) {
    const t = tabs.get(tabId);
    if (!t) return false;
    await switchTo(t.space);
    spaces.get(t.space).active = t.id;
    await setPanel(false);
    layout();
    push();
    showWindow();
    return true;
  },
  async state() {
    return [...tabs.values()].map((t) => {
      const s = spaces.get(t.space);
      return {
        tabId: t.id,
        windowId: 1,
        normal: true,
        index: s.tabIds.indexOf(t.id),
        active: s.active === t.id,
        groupId: t.space === HOME ? -1 : t.space,
        url: t.wc.isDestroyed() ? "" : t.wc.getURL(),
        title: t.title,
        targetId: t.targetId,
      };
    });
  },
  async paint(list) {
    for (const s of spaces.values()) s.look = null;
    for (const x of list) {
      const s = spaces.get(x.groupId);
      if (s) s.look = { id: x.id, state: x.state, name: x.name, by: x.by || "user" };
    }
    for (const t of tabs.values()) rest(t);
    layout();
    push();
    return true;
  },
  async veil() {
    return true;
  }, // the control bar is not part of the page here
  async panel(data) {
    // Pictures come only when they change; keep the ones already here.
    const had = new Map((panelData.spaces || []).map((x) => [x.id, x.thumb]));
    for (const x of data.spaces || []) if (x.thumb === undefined) x.thumb = had.get(x.id) ?? null;
    panelData = data;
    push();
    return true;
  },
  async front() {
    showWindow();
    return true;
  },
  async reloadUi() {
    shell.webContents.reloadIgnoringCache();
    bar.webContents.reloadIgnoringCache();
    return true;
  },
  /** The idle time core.mjs uses, so Settings take effect without a restart. */
  async prefs() {
    return { idleMinutes: prefs.idleMinutes };
  },
  async profiles() {
    return profiles.map((p) => ({ id: p.id, name: p.name, color: p.color, isDefault: p.id === "Default" }));
  },
};
ipcMain.handle("spaces", (e, fn, args) => {
  if (!bridge || e.sender !== bridge.webContents || !Object.hasOwn(api, fn)) throw new Error("refused");
  return api[fn](...(args || []));
});

// ---- what the user does in our own pages --------------------------------------------
const act = {
  newTab() {
    addTab(current, newTabUrl(spaces.get(current).profile)).then(() => shell.webContents.send("focusAddress"));
    shell.webContents.focus();
  },
  closeTab(id) {
    closeTab(id ?? spaces.get(current).active);
  },
  selectTab(id) {
    const t = tabs.get(id);
    if (!t || t.space !== current) return;
    const was = activeTab();
    if (was && was !== t) {
      was.wc.stopFindInPage("clearSelection");
      if (asking) answer(asking.id, null);
    }
    spaces.get(current).active = id;
    layout();
    push();
    t.wc.focus();
  },
  /** The next tab, or the one before, going round. */
  stepTab(by) {
    const s = spaces.get(current);
    const n = s.tabIds.length;
    if (n < 2) return;
    act.selectTab(s.tabIds[(s.tabIds.indexOf(s.active) + (by < 0 ? n - 1 : 1)) % n]);
  },
  moveTab(arg) {
    const s = spaces.get(current);
    const from = s.tabIds.indexOf(arg?.id);
    const to = Math.max(0, Math.min(s.tabIds.length - 1, Number(arg?.index)));
    if (from < 0 || !Number.isInteger(to) || from === to) return void push();
    s.tabIds.splice(to, 0, s.tabIds.splice(from, 1)[0]);
    push();
    changed();
  },
  duplicateTab(id) {
    const t = tabs.get(id);
    if (t && t.space === current && /^https?:/.test(t.url)) addTab(current, t.url);
  },
  closeOthers(id) {
    const s = spaces.get(current);
    if (s.tabIds.includes(id)) { for (const x of [...s.tabIds]) if (x !== id) closeTab(x); }
  },
  /** Bring back the page closed last, where it was. */
  reopenTab() {
    const c = closed.pop();
    if (!c) return;
    const s = spaces.get(c.space);
    const key = s && s.profile === c.profile && !s.look ? c.space : HOME;
    if (spaces.get(key).profile !== c.profile) return act.reopenTab();
    addTab(key, c.url).then(async (t) => {
      const ids = spaces.get(key).tabIds;
      ids.splice(Math.min(c.index, ids.length - 1), 0, ids.splice(ids.indexOf(t.id), 1)[0]);
      await switchTo(key);
      await setPanel(false);
      push();
    }).catch(() => {});
  },
  tabMenu(id) {
    const t = tabs.get(id);
    if (!t || t.space !== current) return;
    const s = spaces.get(current);
    Menu.buildFromTemplate([
      {
        label: T("mNewTabRight"),
        click: () =>
          addTab(current, newTabUrl(s.profile)).then((n) => {
            act.moveTab({ id: n.id, index: s.tabIds.indexOf(id) + 1 });
            shell.webContents.focus();
            shell.webContents.send("focusAddress");
          }),
      },
      { type: "separator" },
      { label: T("mReload"), click: () => t.wc.reload() },
      { label: T("mDuplicate"), enabled: /^https?:/.test(t.url), click: () => act.duplicateTab(id) },
      {
        label: t.wc.isAudioMuted() ? T("mUnmuteSite") : T("mMuteSite"),
        click: () => t.wc.setAudioMuted(!t.wc.isAudioMuted()),
      },
      ...(current === HOME && !t.settings && !internal(t.url)
        ? [{ type: "separator" }, { label: T("mGive"), click: () => host({ type: "toggle", tabId: id, groupId: -1 }) }]
        : []),
      { type: "separator" },
      {
        label: T("mClose"),
        accelerator: "CmdOrCtrl+W",
        registerAccelerator: false,
        click: () => closeTab(id),
      },
      { label: T("mCloseOthers"), enabled: s.tabIds.length > 1, click: () => act.closeOthers(id) },
      { label: T("mReopen"), enabled: closed.length > 0, click: () => act.reopenTab() },
    ]).popup({ window: win });
  },
  muteTab(id) {
    const t = tabs.get(id);
    if (!t || spaces.get(t.space)?.muted) return;
    t.hushed = !t.wc.isAudioMuted();
    t.wc.setAudioMuted(t.hushed);
    push();
  },
  bookmark() {
    const t = activeTab();
    const k = markKey(t);
    if (!k) return;
    if (bookmarks.has(k)) bookmarks.delete(k);
    else {bookmarks.set(k, {
        profile: spaces.get(t.space).profile,
        url: t.url,
        title: t.title || t.url,
        fav: t.favUrl || "",
        at: Date.now(),
      });}
    if (!HIDDEN) writeJson("bookmarks.json", [...bookmarks.values()]);
    push();
  },
  history() {
    const s = spaces.get(current);
    const key = s.look || s.muted ? HOME : current;
    addTab(key, historyUrl(spaces.get(key).profile)).then(async () => {
      await switchTo(key);
      await setPanel(false);
    }).catch(() => {});
  },
  answer(arg) {
    answer(Number(arg?.id), arg?.yes === true ? true : arg?.yes === false ? false : null);
  },
  // ---- the address field
  suggest(text) {
    shell.webContents.send("suggest", suggest(text));
  },
  overlay(on) {
    on = !!on && !panelOpen;
    if (on === overlay) return;
    overlay = on;
    layout();
    push();
  },
  focusPage() {
    activeTab()?.wc.focus();
  },
  // ---- find in page
  find(arg) {
    const t = activeTab();
    const text = String(arg?.text || "");
    if (!t) return;
    if (!text) {
      t.wc.stopFindInPage("clearSelection");
      shell.webContents.send("found", { at: 0, of: 0 });
      return;
    }
    t.wc.findInPage(text, { forward: arg.forward !== false, findNext: !arg.again });
  },
  findStop(keep) {
    const t = activeTab();
    if (!t) return;
    t.wc.stopFindInPage(keep ? "keepSelection" : "clearSelection");
    t.wc.focus();
  },
  // ---- downloads
  showDownload(id) {
    const d = downloads.find((x) => x.id === id);
    if (d && d.state === "done" && fs.existsSync(d.file)) desktop.showItemInFolder(d.file);
    else desktop.openPath(app.getPath("downloads"));
  },
  cancelDownload(id) {
    downloadItems.get(id)?.cancel();
  },
  clearDownloads() {
    for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== "going") downloads.splice(i, 1);
    push();
  },
  // ---- the control bar goes where the user drags it, and stays there
  barDrag(arg) {
    if (!win || !arg) return;
    const [w, h] = win.getContentSize();
    if (arg.reset) {
      barPos = { x: 0.5, up: 0 };
      barFrom = null;
      saveUi();
      layout();
      return void push();
    }
    if (arg.start) return void (barFrom = bar.getBounds());
    if (!barFrom || !Number.isFinite(arg.dx) || !Number.isFinite(arg.dy)) return;
    const free = Math.max(1, w - BAR.w), low = h - BAR.h - 2 - FRAME;
    barPos = { x: Math.min(1, Math.max(0, (barFrom.x + arg.dx) / free)), up: Math.max(0, low - (barFrom.y + arg.dy)) };
    // Near the middle of the bottom edge it settles back where it started.
    if (arg.end) {
      if (Math.abs(barPos.x - 0.5) * free < 28 && barPos.up < 20) barPos = { x: 0.5, up: 0 };
      barFrom = null;
      saveUi();
      push();
    }
    layout();
  },
  navigate(text) {
    const t = activeTab();
    if (!t) return;
    const u = toUrl(text, spaces.get(current).profile);
    if (t.settings) return void addTab(current, u);
    t.wc.loadURL(u).catch(() => {});
    t.wc.focus();
  }, // the settings tab never leaves its page
  /** Open Settings (at a section), in the user's own Desk; one settings tab at a time. */
  settings(section) {
    const cur = spaces.get(current);
    const key = cur.look || cur.muted ? HOME : current;
    const id = typeof section === "string" && /^[a-z]+$/.test(section) ? section : "";
    const t = [...tabs.values()].find((x) => x.settings && x.space === key) ||
      [...tabs.values()].find((x) => x.settings);
    const show = async (x) => {
      await switchTo(x.space);
      spaces.get(x.space).active = x.id;
      await setPanel(false);
      layout();
      push();
      x.wc.focus();
      if (id) x.wc.executeJavaScript(`location.hash = ${JSON.stringify("#" + id)}`).catch(() => {});
    };
    if (t) return void show(t);
    addTab(key, SETTINGS + (id ? "#" + id : ""), { settings: true }).then(show).catch(() => {});
  },
  back() {
    activeTab()?.wc.navigationHistory.goBack();
  },
  forward() {
    activeTab()?.wc.navigationHistory.goForward();
  },
  reload() {
    const t = activeTab();
    if (t) t.loading ? t.wc.stop() : t.wc.reload();
  },
  togglePanel() {
    setPanel(!panelOpen);
  },
  panelShown() {
    if (!panelPending) return;
    panelPending = false;
    layout();
  },
  async openSpace(key) {
    if (spaces.has(key)) {
      current = key;
      push();
    }
    await setPanel(false, true);
    await switchTo(key);
    activeTab()?.wc.focus();
  },
  async openTab(arg) {
    const s = spaces.get(arg?.key);
    if (!s || !s.tabIds.includes(arg.id)) return;
    s.active = arg.id;
    await act.openSpace(s.key);
  },
  newSpace(profileId) {
    host({ type: "new", profileId: findProfile(typeof profileId === "string" ? profileId : null)?.id });
  },
  closeSpace(key) {
    const s = spaces.get(key);
    if (!s || key === HOME) return;
    if (s.look) host({ type: "close", groupId: key });
    else for (const id of [...s.tabIds]) closeTab(id);
    setTimeout(() => host({ type: "panel" }), 300);
  },
  pin(key) {
    const s = spaces.get(key);
    if (!s || key === HOME) return;
    s.pinned = !s.pinned;
    host({ type: "pin", groupId: key, on: s.pinned });
    push();
  },
  /** Close what agents have finished with. Pinned Desks and the one on screen stay. */
  cleanUp() {
    for (const s of [...spaces.values()]) {
      if (s.look?.state === "done" && s.look.by === "agent" && !s.pinned && s.key !== current) act.closeSpace(s.key);
    }
  },
  reorder(keys) {
    if (!Array.isArray(keys)) return;
    order = keys.filter((k) => spaces.has(k));
    push();
  },
  toggle() {
    const s = spaces.get(current);
    if (s.look) host({ type: "toggle", groupId: s.key });
  },
  /** Take over, or hand back, a Desk straight from its card in the overview. */
  toggleSpace(key) {
    const s = spaces.get(key);
    if (s?.look && s.look.state !== "done") {
      host({ type: "toggle", groupId: s.key });
      setTimeout(() => host({ type: "panel" }), 300);
    }
  },
  stop() {
    const s = spaces.get(current);
    if (s.look) host({ type: "stop", groupId: s.key });
  },
  give() {
    const t = activeTab();
    if (t && current === HOME && !t.settings && !internal(t.wc.getURL())) {
      host({ type: "toggle", tabId: t.id, groupId: -1 });
    }
  },
  addProfile(name) {
    addProfile(name);
  },
  renameProfile(arg) {
    const p = profiles.find((x) => x.id === arg?.id);
    const n = String(arg?.name || "").trim().slice(0, 40);
    if (p && n) {
      p.name = n;
      saveProfiles();
      push();
    }
  },
  colorProfile(arg) {
    const p = profiles.find((x) => x.id === arg?.id);
    if (p && PALETTE.includes(arg.color)) {
      p.color = arg.color;
      saveProfiles();
      push();
    }
  },
  deleteProfile(id) {
    removeProfile(id).catch((e) => {
      shell.webContents.send("notice", e.message);
      push();
    });
  },
  /** The menu behind the profile picture, as in Chrome: profiles, then history, downloads and settings. */
  profileMenu() {
    const me = profileOf(spaces.get(current).profile);
    const no = { registerAccelerator: false };
    Menu.buildFromTemplate([
      { label: me.name, enabled: false },
      { type: "separator" },
      ...profiles.map((p) => ({ label: T("mNewSpaceInName", p.name), click: () => act.newSpace(p.id) })),
      { label: T("mManage"), click: manageProfiles },
      { type: "separator" },
      { label: T("mHistory"), accelerator: "CmdOrCtrl+Y", ...no, click: () => act.history() },
      {
        label: T("mDownloads"),
        accelerator: "Alt+CmdOrCtrl+L",
        ...no,
        click: () => desktop.openPath(downloadDir()),
      },
      {
        label: T("mBookmark"),
        accelerator: "CmdOrCtrl+D",
        ...no,
        enabled: !!markKey(activeTab()),
        click: () => act.bookmark(),
      },
      { type: "separator" },
      { label: T("mSettings"), accelerator: "CmdOrCtrl+,", ...no, click: () => act.settings() },
    ]).popup({ window: win });
  },
  ready() {
    shotsSent.clear();
    if (overlay) {
      overlay = false;
      layout();
    }
    push();
  },
};
ipcMain.on("ui", (e, name, arg) => {
  const fromShell = shell && e.sender === shell.webContents;
  const fromBar = bar && e.sender === bar.webContents;
  if (!(fromShell || (fromBar && ["toggle", "stop", "ready", "barDrag"].includes(name))) || !Object.hasOwn(act, name)) {
    return;
  }
  act[name](arg);
});

function pageMenu(t, p) {
  const items = [];
  const away = t.settings ? spaces.get(t.space).key : t.space; // links from the settings page open beside it, never in it
  if (p.linkURL) {
    items.push(
      { label: T("mOpenLink"), click: () => addTab(away, p.linkURL, { activate: false }) },
      { label: T("mCopyLink"), click: () => clipboard.writeText(p.linkURL) },
      { label: T("mDownloadLink"), click: () => t.wc.downloadURL(p.linkURL) },
      { type: "separator" },
    );
  }
  if (p.mediaType === "image" && p.srcURL) {
    items.push(
      {
        label: T("mOpenImage"),
        click: () => addTab(away, p.srcURL, { activate: false }),
      },
      { label: T("mSaveImage"), click: () => t.wc.downloadURL(p.srcURL) },
      { label: T("mCopyImage"), click: () => t.wc.copyImageAt(p.x, p.y) },
      {
        label: T("mCopyImageAddr"),
        click: () => clipboard.writeText(p.srcURL),
      },
      { type: "separator" },
    );
  }
  const picked = (p.selectionText || "").trim();
  if (picked && !p.isEditable) {
    items.push({
      label: T("mSearchFor", engine, picked.length > 28 ? picked.slice(0, 28) + "…" : picked),
      click: () => addTab(away, ENGINES[engine] + encodeURIComponent(picked)),
    });
  }
  if (p.isEditable) {
    items.push(
      { role: "cut", label: T("mCut") },
      { role: "copy", label: T("mCopy") },
      { role: "paste", label: T("mPaste") },
      { role: "selectAll", label: T("mSelectAll") },
      { type: "separator" },
    );
  } else if (p.selectionText) items.push({ role: "copy", label: T("mCopy") }, { type: "separator" });
  items.push(
    {
      label: T("mBack"),
      enabled: t.wc.navigationHistory.canGoBack(),
      click: () => t.wc.navigationHistory.goBack(),
    },
    {
      label: T("mForward"),
      enabled: t.wc.navigationHistory.canGoForward(),
      click: () => t.wc.navigationHistory.goForward(),
    },
    { label: T("mReload"), click: () => t.wc.reload() },
    { type: "separator" },
    { label: T("mInspect"), click: () => t.wc.inspectElement(p.x, p.y) },
  );
  Menu.buildFromTemplate(items).popup({ window: win });
}
function menu() {
  const tabAt = (n) => ({
    label: `Tab ${n}`,
    accelerator: `CmdOrCtrl+${n}`,
    visible: false,
    click: () => {
      const ids = spaces.get(current).tabIds;
      const id = n === 9 ? ids.at(-1) : ids[n - 1];
      if (id) act.selectTab(id);
    },
  }); // ⌘9 is the last tab, as in Chrome
  const L = T;
  app.setAboutPanelOptions({
    applicationName: "Daybreak",
    applicationVersion: app.getVersion(),
    version: `Electron ${process.versions.electron}`,
    copyright: L("sSdk"),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin"
      ? [{
        label: L("mApp"),
        submenu: [
          { role: "about", label: L("mAbout") },
          { type: "separator" },
          { label: L("mSettings"), accelerator: "CmdOrCtrl+,", click: () => act.settings() },
          { type: "separator" },
          { role: "services", label: L("mServices") },
          { type: "separator" },
          { role: "hide", label: L("mHide") },
          { role: "hideOthers", label: L("mHideOthers") },
          { role: "unhide", label: L("mShowAll") },
          { type: "separator" },
          { role: "quit", label: L("mQuit") },
        ],
      }]
      : []),
    {
      label: L("mFile"),
      submenu: [
        { label: L("mNewTab"), accelerator: "CmdOrCtrl+T", click: () => act.newTab() },
        {
          label: L("mNewSpace"),
          accelerator: "CmdOrCtrl+Shift+N",
          click: () => act.newSpace(spaces.get(current).profile),
        },
        {
          label: L("mCloseTab"),
          accelerator: "CmdOrCtrl+W",
          click: () => (panelOpen ? setPanel(false) : act.closeTab()),
        },
        { label: L("mReopen"), accelerator: "CmdOrCtrl+Shift+T", click: () => act.reopenTab() },
        { label: L("mPrint"), accelerator: "CmdOrCtrl+P", click: () => activeTab()?.wc.print() },
        { type: "separator" },
        {
          label: L("mOpenLocation"),
          accelerator: "CmdOrCtrl+L",
          click: async () => {
            await setPanel(false);
            shell.webContents.focus();
            shell.webContents.send("focusAddress");
          },
        },
        ...(process.platform === "darwin" ? [] : [{ type: "separator" }, {
          label: L("mSettings"),
          accelerator: "CmdOrCtrl+,",
          click: () => act.settings(),
        }]),
      ],
    },
    {
      label: L("mEdit"),
      submenu: [
        { role: "undo", label: L("mUndo") },
        { role: "redo", label: L("mRedo") },
        { type: "separator" },
        { role: "cut", label: L("mCut") },
        { role: "copy", label: L("mCopy") },
        { role: "paste", label: L("mPaste") },
        { role: "pasteAndMatchStyle", label: L("mPasteMatch") },
        { role: "delete", label: L("mDelete") },
        { role: "selectAll", label: L("mSelectAll") },
        { type: "separator" },
        // In the overview ⌘F searches the Desks; on a page it finds in the page. Our own page decides which.
        {
          label: L("mFind"),
          accelerator: "CmdOrCtrl+F",
          click: () => {
            const t = activeTab();
            if (t?.settings && !panelOpen) {
              return void t.wc.executeJavaScript("document.querySelector('#q')?.focus()").catch(() => {});
            }
            shell.webContents.focus();
            shell.webContents.send("find", "open");
          },
        },
        { label: L("mFindNext"), accelerator: "CmdOrCtrl+G", click: () => shell.webContents.send("find", "next") },
        {
          label: L("mFindPrev"),
          accelerator: "CmdOrCtrl+Shift+G",
          click: () => shell.webContents.send("find", "prev"),
        },
      ],
    },
    {
      label: L("mView"),
      submenu: [
        {
          label: L("mSpaces"),
          accelerator: "Alt+S",
          click: () => act.togglePanel(),
        },
        {
          label: L("mSpaces"),
          accelerator: "CmdOrCtrl+Shift+S",
          visible: false,
          click: () => act.togglePanel(),
        },
        { type: "separator" },
        { label: L("mReload"), accelerator: "CmdOrCtrl+R", click: () => act.reload() },
        {
          label: L("mHardReload"),
          accelerator: "CmdOrCtrl+Shift+R",
          click: () => activeTab()?.wc.reloadIgnoringCache(),
        },
        {
          label: L("mSource"),
          accelerator: "Alt+CmdOrCtrl+U",
          click: () => {
            const t = activeTab();
            if (t && /^https?:/.test(t.url)) addTab(current, "view-source:" + t.url);
          },
        },
        {
          label: L("mEngine"),
          submenu: Object.keys(ENGINES).map((name) => ({
            label: name,
            type: "radio",
            checked: name === engine,
            click: () => {
              engine = name;
              saveUi();
              push();
            },
          })),
        },
        { label: L("mBack"), accelerator: "CmdOrCtrl+[", click: () => act.back() },
        { label: L("mForward"), accelerator: "CmdOrCtrl+]", click: () => act.forward() },
        { type: "separator" },
        { role: "resetZoom", label: L("mActual") },
        { role: "zoomIn", label: L("mZoomIn") },
        { role: "zoomOut", label: L("mZoomOut") },
        { type: "separator" },
        { role: "togglefullscreen", label: L("mFull") },
        {
          label: L("mNextTab"),
          accelerator: "Ctrl+Tab",
          click: () => act.stepTab(1),
        },
        { label: L("mPrevTab"), accelerator: "Ctrl+Shift+Tab", click: () => act.stepTab(-1) },
        { label: L("mNextTab"), accelerator: "Alt+CmdOrCtrl+Right", visible: false, click: () => act.stepTab(1) },
        {
          label: L("mPrevTab"),
          accelerator: "Alt+CmdOrCtrl+Left",
          visible: false,
          click: () => act.stepTab(-1),
        },
        { label: L("mDownloads"), accelerator: "Alt+CmdOrCtrl+L", click: () => desktop.openPath(downloadDir()) },
        { type: "separator" },
        {
          label: L("mDevTools"),
          accelerator: "Alt+CmdOrCtrl+I",
          click: () => activeTab()?.wc.openDevTools({ mode: "detach" }),
        },
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(tabAt),
      ],
    },
    {
      label: L("mAgent"),
      submenu: [
        { label: L("mToggle"), accelerator: "CmdOrCtrl+Shift+Y", click: () => act.toggle() },
        { label: L("mStopTask"), click: () => act.stop() },
        { type: "separator" },
        { label: L("mGive"), click: () => act.give() },
        { label: L("mCleanUp"), click: () => act.cleanUp() },
      ],
    },
    {
      label: L("mBookmarks"),
      submenu: [{ label: L("mBookmark"), accelerator: "CmdOrCtrl+D", click: () => act.bookmark() }, {
        label: L("mHistory"),
        accelerator: "CmdOrCtrl+Y",
        click: () => act.history(),
      }],
    },
    {
      label: L("mProfiles"),
      submenu: [{ label: L("mNewSpaceIn"), click: () => act.profileMenu() }, {
        label: L("mManage"),
        click: manageProfiles,
      }],
    },
    {
      label: L("mWindow"),
      role: "windowMenu",
      submenu: [
        { role: "minimize", label: L("mMinimize") },
        { role: "zoom", label: L("mZoom") },
        { type: "separator" },
        { role: "front", label: L("mFront") },
      ],
    },
  ]));
}

/** Our own pages (tab strip and control bar) are told the language in their address, and loaded again when it changes. */
function loadOurs() {
  shell.webContents.loadFile(path.join(UI, "shell.html"), { query: { lang: LANG } });
  bar.webContents.loadFile(path.join(UI, "bar.html"), { query: { lang: LANG } });
}
/** Say everything again in another language: menus, our own pages, and the browser's own pages open in tabs. */
function applyLang() {
  const was = LANG;
  resolveLang();
  menu();
  if (was === LANG) return;
  loadOurs();
  for (const t of tabs.values()) {
    if (t.wc.isDestroyed()) continue;
    const u = t.wc.getURL();
    const profile = spaces.get(t.space)?.profile;
    if (t.settings) t.wc.reload();
    else if (u.startsWith(NEWTAB)) t.wc.loadURL(newTabUrl(profile)).catch(() => {});
    else if (u.startsWith(HISTORY)) t.wc.loadURL(historyUrl(profile)).catch(() => {});
    else if (internal(u)) {
      const [base, hash = ""] = u.split("#");
      let data = {};
      try {
        data = JSON.parse(decodeURIComponent(hash)) || {};
      } catch {}
      t.wc.loadURL(base + "#" + enc({ ...data, lang: LANG, still: prefs.still })).catch(() => {});
    }
  }
}
// ---- Settings: what the settings page may read and change ---------------------------------------------
function settingsState() {
  const cmd = path.join(os.homedir(), ".local", "bin", "daybreak");
  const lname = I18N.NAMES[I18N.pick(systemLang())];
  return {
    lang: LANG,
    prefs: { ...prefs },
    systemLangName: lname,
    engine,
    engines: Object.keys(ENGINES),
    barMoved: barPos.x !== 0.5 || barPos.up !== 0,
    downloadDir: downloadDir(),
    downloadDirShown: tilde(downloadDir()),
    palette: PALETTE,
    profiles: profiles.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isDefault: p.id === "Default",
      spaces: usedBy(p.id),
    })),
    perms: [...perms].map(([key, value]) => {
      const [profile, origin, permission] = key.split(" ");
      return { key, profile, origin, permission, value };
    }).sort((a, b) => a.origin.localeCompare(b.origin)),
    agents: {
      skillInstalled: skillInstalled(),
      command: fs.existsSync(cmd) ? tilde(cmd) : tilde(path.join(path.dirname(__dirname), "daybreak")),
    },
    about: {
      version: app.getVersion(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      data: app.getPath("userData"),
      dataShown: tilde(app.getPath("userData")),
    },
  };
}
const SETTERS = {
  lang: (v) => {
    prefs.lang = v;
    applyLang();
  },
  theme: (v) => {
    prefs.theme = v;
    nativeTheme.themeSource = v;
  },
  engine: (v) => {
    if (!Object.hasOwn(ENGINES, v)) throw new Error("unknown search engine");
    engine = v;
    menu();
  },
  startup: (v) => {
    prefs.startup = v;
  },
  askDownload: (v) => {
    prefs.askDownload = v;
  },
  idleMinutes: (v) => {
    prefs.idleMinutes = v;
  },
  muteAgents: (v) => {
    prefs.muteAgents = v;
    for (const t of tabs.values()) if (spaces.get(t.space)?.muted && !t.wc.isDestroyed()) t.wc.setAudioMuted(v);
  },
  still: (v) => {
    prefs.still = v;
  },
};
const RUN = {
  async chooseDownloadDir() {
    userAsked();
    const r = await dialog.showOpenDialog(win, {
      defaultPath: downloadDir(),
      properties: ["openDirectory", "createDirectory"],
    });
    if (!r.canceled && r.filePaths[0]) {
      prefs.downloadDir = r.filePaths[0];
      saveUi();
    }
  },
  showDownloads() {
    desktop.openPath(downloadDir());
  },
  revealData() {
    desktop.openPath(app.getPath("userData"));
  },
  resetBar() {
    barPos = { x: 0.5, up: 0 };
    saveUi();
    layout();
    push();
  },
  async clearData(arg) {
    const p = profiles.find((x) => x.id === arg?.profile);
    if (!p) throw new Error("no such profile");
    const ses = sessionOf(p.id);
    if (arg.history) {
      for (const [k, h] of history) if (h.profile === p.id) history.delete(k);
      for (const k of Object.keys(visits)) if (visits[k].profile === p.id) delete visits[k];
      for (let i = closed.length - 1; i >= 0; i--) if (closed[i].profile === p.id) closed.splice(i, 1);
      if (!HIDDEN) {
        writeJson("history.json", [...history.values()]);
        writeJson("visits.json", visits);
      }
    }
    if (arg.cookies) await ses.clearStorageData();
    if (arg.cache) {
      await ses.clearCache();
      icons.clear();
      iconData.clear();
    }
    return { ok: true };
  },
  setPerm(arg) {
    if (!perms.has(arg?.key) || !["allow", "block"].includes(arg.value)) return;
    perms.set(arg.key, arg.value);
    if (!HIDDEN) writeJson("perms.json", [...perms]);
  },
  forgetPerm(key) {
    perms.delete(key);
    if (!HIDDEN) writeJson("perms.json", [...perms]);
  },
  forgetAllPerms() {
    perms.clear();
    if (!HIDDEN) writeJson("perms.json", []);
  },
  addProfile(name) {
    if (typeof name === "string" && name.trim()) addProfile(name);
  },
  renameProfile(arg) {
    act.renameProfile(arg);
  },
  colorProfile(arg) {
    act.colorProfile(arg);
  },
  async deleteProfile(id) {
    try {
      await removeProfile(id);
    } catch (e) {
      return { error: e.message };
    }
  },
  copy(text) {
    clipboard.writeText(String(text || "").slice(0, 500));
  },
  showIntro() {
    const cur = spaces.get(current);
    const key = cur.look || cur.muted ? HOME : current;
    addTab(key, welcomeUrl()).catch(() => {});
  },
};
/** Only the settings tab, showing the settings page, in a Desk of the user's own, may call these. */
const fromSettings = (e) => {
  const t = tabs.get(e.sender.id);
  const s = t && spaces.get(t.space);
  return !!t?.settings && !!s && !s.look && !s.muted && e.sender.getURL().startsWith(SETTINGS);
};
ipcMain.handle("settings:get", (e) => {
  if (!fromSettings(e)) throw new Error("refused");
  return settingsState();
});
ipcMain.handle("settings:set", async (e, key, value) => {
  if (!fromSettings(e) || !Object.hasOwn(SETTERS, key)) throw new Error("refused");
  if (Object.hasOwn(PREF_OK, key) && !PREF_OK[key](value)) throw new Error("invalid value");
  await SETTERS[key](value);
  saveUi();
  push();
  return settingsState();
});
ipcMain.handle("settings:run", async (e, name, arg) => {
  if (!fromSettings(e) || !Object.hasOwn(RUN, name)) throw new Error("refused");
  const result = await RUN[name](arg);
  push();
  return { ...settingsState(), result };
});

function openWindow() {
  win = new BaseWindow({
    width: 1320,
    height: 900,
    minWidth: 640,
    minHeight: 440,
    show: false,
    title: "Daybreak",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 14, y: 13 },
  });
  const ours = () =>
    new WebContentsView({ webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true } });
  shell = ours();
  bar = ours();
  bar.setBackgroundColor("#00000000");
  shell.setBackgroundColor("#00000000");
  bar.setVisible(false);
  win.contentView.addChildView(shell);
  win.contentView.addChildView(bar);
  for (const v of [shell, bar]) v.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  loadOurs();
  win.on("resize", layout);
  // Closing the window keeps every Desk alive; agents go on working with nothing on screen.
  win.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  layout();
}

app.on("before-quit", () => {
  quitting = true;
});
app.on("activate", () => {
  if (win && !win.isVisible() && !HIDDEN) {
    win.show();
    win.focus();
  }
});
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const saved = readJson("profiles.json");
  if (
    Array.isArray(saved) && saved[0]?.id === "Default" &&
    saved.every((p) => p && typeof p.id === "string" && /^[A-Za-z0-9]+$/.test(p.id) && typeof p.name === "string")
  ) profiles = saved;
  if (!HIDDEN) visits = readJson("visits.json") || {};
  if (!HIDDEN) {
    for (
      const h of readJson("history.json") || []
    ) if (h && typeof h.url === "string" && typeof h.profile === "string") history.set(h.profile + " " + h.url, h);
  }
  const ui = readJson("ui.json");
  if (!HIDDEN && ui?.barPos && Number.isFinite(ui.barPos.x) && Number.isFinite(ui.barPos.up)) {
    barPos = { x: ui.barPos.x, up: ui.barPos.up };
  }
  if (!HIDDEN && ui && Object.hasOwn(ENGINES, ui.engine)) engine = ui.engine;
  if (!HIDDEN && ui) {
    for (const k of Object.keys(prefs)) if (Object.hasOwn(ui, k) && PREF_OK[k](ui[k])) prefs[k] = ui[k];
  }
  resolveLang();
  nativeTheme.themeSource = prefs.theme;
  // The first profile is named in the browser's language until the user names it (its name is kept from then on).
  if (!Array.isArray(saved)) profiles[0].name = T("defaultProfile");
  if (!HIDDEN) {
    for (const b of readJson("bookmarks.json") || []) {
      if (b && typeof b.url === "string" && typeof b.profile === "string") bookmarks.set(b.profile + " " + b.url, b);
    }
    for (const e of readJson("perms.json") || []) {
      if (Array.isArray(e) && typeof e[0] === "string" && (e[1] === "allow" || e[1] === "block")) perms.set(e[0], e[1]);
    }
  }
  menu();
  openWindow();
  bridge = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, "bridge-preload.cjs"), sandbox: true, contextIsolation: true },
  });
  await bridge.loadFile(path.join(__dirname, "bridge.html"));
  await restore();
});
