// Chrome extensions, loaded into every profile's session (never a private one). An extension imported from another
// browser is copied into our own data, so that browser updating or removing it changes nothing here; one loaded from
// a folder is used where it is, as a developer expects.
const { app, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { HIDDEN, readJson, readJsonFile, writeJson, ui } = require("./shared.cjs");

/** { id, dir, from: "folder" | "copy", enabled, name, version, description, icon, popup, options } */
const list = [];
/** The extension's own id in each session it is loaded into (an unpacked extension's id follows its folder). */
const loadedIds = new Map();
const sessions = new Set();
const errors = new Map();
const own = () => path.join(app.getPath("userData"), "extensions");
const save = () => writeJson("extensions.json", list.map(({ id, dir, from, enabled }) => ({ id, dir, from, enabled })));

/** A manifest's words can be names of messages in its own _locales. */
function say(dir, manifest, text) {
  const m = /^__MSG_(\w+)__$/.exec(String(text || ""));
  if (!m) return String(text || "");
  for (const lang of [app.getLocale().replace("-", "_"), app.getLocale().split("-")[0], manifest.default_locale]) {
    const msgs = lang && readJsonFile(path.join(dir, "_locales", lang, "messages.json"));
    const hit = msgs && Object.entries(msgs).find(([k]) => k.toLowerCase() === m[1].toLowerCase());
    if (hit) return String(hit[1]?.message || "");
  }
  return m[1];
}
/** What the list shows about an extension, read from its manifest. Throws if the folder holds no extension. */
function describe(dir) {
  const m = readJsonFile(path.join(dir, "manifest.json"));
  if (!m || typeof m !== "object") throw new Error("no manifest.json in that folder");
  if (m.theme) throw new Error("themes are not supported");
  const action = m.action || m.browser_action || m.page_action || {};
  const icons = { ...(typeof action.default_icon === "object" ? action.default_icon : {}), ...m.icons };
  const best = Object.keys(icons).map(Number).filter((n) => n <= 128).sort((a, b) => b - a)[0];
  let icon = "";
  const file = best ? icons[best] : typeof action.default_icon === "string" ? action.default_icon : null;
  if (file) {
    const img = nativeImage.createFromPath(path.join(dir, String(file).replace(/^\//, "")));
    if (!img.isEmpty()) icon = img.resize({ width: 32, quality: "best" }).toDataURL();
  }
  return {
    name: say(dir, m, m.name).slice(0, 60) || path.basename(dir),
    version: String(m.version || ""),
    description: say(dir, m, m.description).slice(0, 200),
    icon,
    popup: typeof action.default_popup === "string" ? action.default_popup.replace(/^\//, "") : "",
    options: String(m.options_ui?.page || m.options_page || "").replace(/^\//, ""),
  };
}

async function loadOne(x, ses) {
  try {
    const e = await ses.extensions.loadExtension(x.dir, { allowFileAccess: false });
    loadedIds.set(x.id, e.id);
    errors.delete(x.id);
  } catch (e) {
    errors.set(x.id, String(e.message || e).slice(0, 160));
  }
}
const unloadOne = (x) => {
  const eid = loadedIds.get(x.id);
  if (eid) { for (const s of sessions) s.extensions.removeExtension(eid); }
};

/** The saved list, read at start. */
function loadExtensions() {
  for (const x of (!HIDDEN && readJson("extensions.json")) || []) {
    if (!x || typeof x.dir !== "string" || !fs.existsSync(x.dir)) continue;
    try {
      list.push({
        id: String(x.id),
        dir: x.dir,
        from: x.from === "copy" ? "copy" : "folder",
        enabled: x.enabled !== false,
        ...describe(x.dir),
      });
    } catch {}
  }
}
/** A profile's session was just made: everything that is on runs in it too. Resolves when they are loaded. */
function attach(profile, ses) {
  if (profile.private || sessions.has(ses)) return Promise.resolve();
  sessions.add(ses);
  return Promise.all(list.filter((x) => x.enabled).map((x) => loadOne(x, ses)));
}
const loadEverywhere = (x) => Promise.all([...sessions].map((s) => loadOne(x, s)));

/** A standalone extension import leaves existing versions and the user's enable switches alone. */
async function importExtensions(entries, { skipInstalled = false } = {}) {
  let extensions = 0, skipped = 0, failed = 0;
  for (const x of entries) {
    if (skipInstalled && list.some((e) => e.id === x.id)) {
      skipped++;
      continue;
    }
    try {
      await addExtension(x.dir, { copy: true, enabled: x.enabled, id: x.id });
      if (x.enabled && errors.has(x.id)) failed++;
      else extensions++;
    } catch {
      failed++;
    }
  }
  return { extensions, skipped, failed };
}

/** Adds an extension from `dir`. `copy` keeps a copy of our own (an import); otherwise the folder is used in place. */
async function addExtension(dir, { copy = false, enabled = true, id } = {}) {
  const info = describe(dir);
  const key = id || path.basename(dir).replace(/[^\w.-]/g, "").slice(0, 64) || "ext";
  const existing = list.find((x) => x.id === key);
  if (existing) unloadOne(existing);
  let at = dir;
  if (copy) {
    at = path.join(own(), key);
    fs.rmSync(at, { recursive: true, force: true });
    fs.mkdirSync(own(), { recursive: true });
    fs.cpSync(dir, at, { recursive: true, filter: (f) => !f.includes(`${path.sep}_metadata`) });
  }
  const x = { id: key, dir: at, from: copy ? "copy" : "folder", enabled, ...info };
  if (existing) list.splice(list.indexOf(existing), 1, x);
  else list.push(x);
  save();
  if (enabled) await loadEverywhere(x);
  ui.push();
  return x;
}
async function setEnabled(id, on) {
  const x = list.find((e) => e.id === id);
  if (!x || x.enabled === !!on) return;
  x.enabled = !!on;
  save();
  if (on) await loadEverywhere(x);
  else unloadOne(x);
  ui.push();
}
function removeExtension(id) {
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) return;
  const [x] = list.splice(i, 1);
  unloadOne(x);
  if (x.from === "copy" && x.dir.startsWith(own())) fs.rmSync(x.dir, { recursive: true, force: true });
  save();
  ui.push();
}
const enabledExtensionCount = () => list.reduce((n, x) => n + Number(x.enabled), 0);

/** The address of an extension's own page, `kind` "popup" or "options", once it is loaded. */
const pageOf = (id, kind) => {
  const x = list.find((e) => e.id === id), eid = loadedIds.get(id);
  return x?.enabled && eid && x[kind] ? `chrome-extension://${eid}/${x[kind]}` : null;
};
/** What the toolbar and Settings show. */
const extensionsInfo = () =>
  list.map(({ id, name, version, description, icon, popup, options, enabled, from }) => ({
    id,
    name,
    version,
    description,
    icon,
    popup: !!popup,
    options: !!options,
    enabled,
    from,
    error: errors.get(id) || "",
  }));

module.exports = {
  loadExtensions,
  attach,
  importExtensions,
  addExtension,
  setEnabled,
  removeExtension,
  pageOf,
  extensionsInfo,
  enabledExtensionCount,
};
