// Chrome extensions, loaded into every profile's session (never a private one). An extension imported from another
// browser is copied into our own data, so that browser updating or removing it changes nothing here; one loaded from
// a folder is used where it is, as a developer expects; one added on the Chrome Web Store is unpacked into our own
// data and follows the store's newer versions.
const { app, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { ElectronChromeExtensions } = require("../../vendor/node_modules/electron-chrome-extensions");
const store = require("../../vendor/node_modules/electron-chrome-web-store");
const { HIDDEN, readJson, readJsonFile, writeJson, ui } = require("./shared.cjs");
const { userAsked } = require("./prefs.cjs");

/** { id, dir, from: "folder" | "copy" | "store", enabled, name, version, description, icon, options } */
const list = [];
/** The extension's own id in each session it is loaded into (an unpacked extension's id follows its folder). */
const loadedIds = new Map();
const sessions = new Set();
const errors = new Map();
const BOTH_NAMES = path.join(__dirname, "..", "extension-preload.cjs");
const own = () => path.join(app.getPath("userData"), "extensions");
/** Where the store's extensions are unpacked, each as the store lays it out: its id, then its version. */
const fromStore = () => path.join(app.getPath("userData"), "store-extensions");
/** The files we keep for an extension: our copy, or all the store sent. A developer's own folder is theirs. */
const kept = (x) => ({ copy: x.dir, store: path.dirname(x.dir) })[x.from];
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
        from: ["copy", "store"].includes(x.from) ? x.from : "folder",
        enabled: x.enabled !== false,
        ...describe(x.dir),
      });
    } catch {}
  }
  setInterval(followStore, 5 * 60 * 60 * 1000).unref();
}
/**
 * A profile's session was just made: everything that is on runs in it too, with the parts of Chrome's extension API
 * that Electron leaves out (tabs, windows, menus, cookies, notifications). `browser` is how those act on our own
 * tabs. Resolves when the extensions are loaded.
 */
function attach(profile, ses, browser) {
  if (profile.private || sessions.has(ses)) return Promise.resolve();
  sessions.add(ses);
  const api = new ElectronChromeExtensions({
    session: ses,
    ...browser,
    selectTab: (wc) => telling || browser.selectTab(wc),
  }).on("browser-action-popup-created", userAsked); // the pop-up may come forward: the user has just pressed its button
  dropLateRequests(api, ses);
  // Registered after the library's own, so it runs once `chrome` is complete.
  for (const type of ["frame", "service-worker"]) ses.registerPreloadScript({ type, filePath: BOTH_NAMES });
  const loaded = Promise.all(list.filter((x) => x.enabled).map((x) => loadOne(x, ses)));
  if (sessions.size === 1) loaded.then(followStore);
  return loaded;
}
/**
 * A worker that was still starting when its extension was switched off goes on to ask for events. The library throws
 * at that, where nothing catches it, and the whole browser stops behind an error box. Such a request is dropped here.
 */
function dropLateRequests({ ctx: { router } }, ses) {
  const add = router.addListener.bind(router);
  router.addListener = (listener, id, event) => {
    if (ses.extensions.getExtension(id)) add(listener, id, event);
  };
}
/** The extension a page of the Chrome Web Store is about. */
const storeItem = (url) =>
  /^https:\/\/chromewebstore\.google\.com\/detail\/(?:[^/]+\/)?([a-p]{32})(?:[/?#]|$)/.exec(url || "")?.[1];
const adding = new Set();
/** What to offer on a page: its extension's { id, state }, "new", "adding" or "added"; nothing when it shows none. */
function storeOffer(url) {
  const id = storeItem(url);
  return id ? { id, state: adding.has(id) ? "adding" : list.some((x) => x.id === id) ? "added" : "new" } : null;
}
/** Fetches an extension from the Chrome Web Store, unpacks it into our own data and loads it as any other. */
async function addFromStore(id) {
  if (adding.has(id)) return;
  adding.add(id);
  ui.push();
  try {
    await addExtension(await store.downloadExtension(id, fromStore()), { from: "store", id });
  } finally {
    adding.delete(id);
    ui.push();
  }
}
/**
 * A store extension's newer version is swapped in in one session by the library, then loaded anew in them all. With
 * no answer from the store, the next check asks again.
 */
async function followStore() {
  const [home] = sessions;
  if (HIDDEN || !home) return;
  await store.updateExtensions(home).catch(() => {});
  for (const x of list.filter((x) => x.from === "store" && x.enabled)) {
    const now = home.extensions.getExtension(loadedIds.get(x.id))?.path;
    if (now && now !== x.dir) await addExtension(now, { from: "store", id: x.id });
  }
}
/** The extension API of the session a page lives in. A private page has none. */
const apiOf = (wc) => ElectronChromeExtensions.fromSession(wc.session);
/**
 * Whatever the library is told about which tab is in front, it asks for that tab in return, the way it passes on an
 * extension's own request. While we are the ones telling, the question is ours and goes unanswered.
 */
let telling = false;
function tell(wc, what) {
  const api = apiOf(wc);
  if (!api) return;
  telling = true;
  try {
    what(api);
  } finally {
    telling = false;
  }
}
/** The tab last in front in each session. */
const inFront = new WeakMap();
function tabShown(wc) {
  inFront.set(wc.session, wc);
  tell(wc, (api) => api.selectTab(wc));
}
/** A page that extensions may see and act on as a tab of `window`. The library takes each new tab for the one in
 *  front, so it is told again which one is. */
function tabOpened(wc, window) {
  tell(wc, (api) => {
    api.addTab(wc, window);
    const front = inFront.get(wc.session);
    if (front && !front.isDestroyed()) api.selectTab(front);
  });
}
/** What extensions add to a page's context menu. */
const menuItems = (wc, params) => apiOf(wc)?.getContextMenuItems(wc, params) ?? [];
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
      await addExtension(x.dir, { from: "copy", enabled: x.enabled, id: x.id });
      if (x.enabled && errors.has(x.id)) failed++;
      else extensions++;
    } catch {
      failed++;
    }
  }
  return { extensions, skipped, failed };
}

/**
 * Adds an extension from `dir`, in place of one already here under the same id. From "copy" (an import) we keep a
 * copy of our own; a "folder" and what the "store" sent are used where they are.
 */
async function addExtension(dir, { from = "folder", enabled = true, id } = {}) {
  const info = describe(dir);
  const key = id || path.basename(dir).replace(/[^\w.-]/g, "").slice(0, 64) || "ext";
  const existing = list.find((x) => x.id === key);
  if (existing) {
    unloadOne(existing);
    // What we kept for the one it replaces goes, unless the new one lives there too (a newer version from the store).
    if (kept(existing) && !dir.startsWith(kept(existing))) fs.rmSync(kept(existing), { recursive: true, force: true });
  }
  let at = dir;
  if (from === "copy") {
    at = path.join(own(), key);
    fs.rmSync(at, { recursive: true, force: true });
    fs.mkdirSync(own(), { recursive: true });
    fs.cpSync(dir, at, { recursive: true, filter: (f) => !f.includes(`${path.sep}_metadata`) });
  }
  const x = { id: key, dir: at, from, enabled, ...info };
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
  if (kept(x)?.startsWith(app.getPath("userData"))) fs.rmSync(kept(x), { recursive: true, force: true });
  save();
  ui.push();
}
const enabledExtensionCount = () => list.reduce((n, x) => n + Number(x.enabled), 0);

/** The address of an extension's options page, once it is loaded. */
const optionsOf = (id) => {
  const x = list.find((e) => e.id === id), eid = loadedIds.get(id);
  return x?.enabled && eid && x.options ? `chrome-extension://${eid}/${x.options}` : null;
};
/** The name of each extension that is running, by the id it runs under: what its button is called. */
const runningNames = () =>
  Object.fromEntries(list.filter((x) => x.enabled && loadedIds.has(x.id)).map((x) => [loadedIds.get(x.id), x.name]));
/** The window's own pages draw the extensions' buttons; their pictures are served to that session. */
const serveIcons = (ses) => ElectronChromeExtensions.handleCRXProtocol(ses);
/** What the toolbar and Settings show. */
const extensionsInfo = () =>
  list.map(({ id, name, version, description, icon, options, enabled, from }) => ({
    id,
    name,
    version,
    description,
    icon,
    options: !!options,
    enabled,
    from,
    error: errors.get(id) || "",
  }));

module.exports = {
  loadExtensions,
  attach,
  storeOffer,
  addFromStore,
  tabOpened,
  tabShown,
  menuItems,
  importExtensions,
  addExtension,
  setEnabled,
  removeExtension,
  optionsOf,
  runningNames,
  serveIcons,
  extensionsInfo,
  enabledExtensionCount,
};
