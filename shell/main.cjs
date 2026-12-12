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
const { spawn } = require("node:child_process");

const {
  UI,
  NEWTAB,
  WELCOME,
  HISTORY,
  ERRORPAGE,
  SETTINGS,
  internal,
  enc,
  HIDDEN,
  readJson,
  writeJson,
  HOME,
  tabs,
  spaces,
  ui,
} = require("./lib/shared.cjs");
const { ENGINES, prefs, PREF_OK, loadPrefs, lang, T, systemLang, resolveLang, downloadDir, tilde, userAsked } = require(
  "./lib/prefs.cjs",
);
const {
  PALETTE,
  profiles,
  PRIVATE,
  isPrivate,
  forgetPrivate,
  profileOf,
  findProfile,
  usedBy,
  loadProfiles,
  sessionOf,
  perms,
  savePerms,
  answer,
  dismiss,
  question,
  downloads,
  downloadItems,
  addProfile,
  renameProfile,
  colorProfile,
  removeProfile,
} = require("./lib/profiles.cjs");
const {
  bookmarks,
  loadPlaces,
  visited,
  forget,
  importPlaces,
  markKey,
  toggleBookmark,
  suggest,
  toUrl,
  searchUrl,
  newTabUrl,
  historyUrl,
  command,
} = require("./lib/places.cjs");
const { findIcon, forgetIcons } = require("./lib/icons.cjs");
const chrome = require("./lib/chrome.cjs");
const {
  loadExtensions,
  attach,
  addExtension,
  setEnabled,
  removeExtension,
  pageOf,
  extensionsInfo,
} = require("./lib/extensions.cjs");

const PRELOAD = path.join(__dirname, "preload.cjs");
const SETTINGS_PRELOAD = path.join(__dirname, "settings-preload.cjs");
const TOP = 84, FRAME = 4, BAR = { w: 580, h: 76 };
// An agent's page sits inside an even edge, its corners following the window's own (rounder since macOS 26).
const PAGE_RADIUS = process.platform === "darwin" && Number(os.release().split(".")[0]) >= 25 ? 12 : 6;

app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|daybreak|Daybreak)\/\S+/g, ""); // sites refuse logins from embedded browsers
// The daemon's debugging pipe would otherwise mark every page as driven by automation (navigator.webdriver), the
// user's own browsing included, and many sites turn such a browser away.
app.commandLine.appendSwitch("disable-blink-features", "AutomationControlled");
/** The languages a page reads (navigator.languages: the browser's locale, then the Mac's preferred ones), so the
 *  header every request carries says the same. */
const acceptLanguages = () => [...new Set([app.getLocale(), ...app.getPreferredSystemLanguages()])].join(",");
app.setName("Daybreak");
if (HIDDEN && app.dock) app.dock.hide();
if (process.env.DAYBREAK_PROFILE) app.setPath("userData", process.env.DAYBREAK_PROFILE);

let win, shell, bar, cursor, bridge, quitting = false;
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
ui.push = () => push();
ui.pushSoon = pushSoon;
ui.shows = (t) => !panelOpen && t.space === current && spaces.get(current)?.active === t.id;
const extensionsReady = new Map();
ui.sessionMade = (p, ses) => {
  ses.setUserAgent(app.userAgentFallback, acceptLanguages()); // the same languages in the header as in the page
  extensionsReady.set(p.id, attach(p, ses));
};
ui.notice = (text) => shell && !shell.webContents.isDestroyed() && shell.webContents.send("notice", text);
const saveUi = () => writeJson("ui.json", { barPos, ...prefs });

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
const welcomeUrl = () => WELCOME + "#" + enc({ skillInstalled: skillInstalled(), lang: lang(), still: prefs.still });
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

/** The tab's icon, fetched with its own logins; dropped if the tab has gone to another site meanwhile. */
async function loadIcon(t, urls) {
  const page = t.url;
  const icon = await findIcon(sessionOf(spaces.get(t.space)?.profile), page, urls);
  if (!icon || !tabs.has(t.id) || !t.url.startsWith(new URL(page).origin)) return;
  t.fav = icon.data;
  t.favUrl = icon.url;
  push();
}

// ---- tabs ----------------------------------------------------------------------
const isNewTab = (u) => u.startsWith(NEWTAB) || u === "about:blank";
const shownUrl = (u) => (isNewTab(u) || internal(u) ? "" : u);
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
    // The overview may have opened before this tab had a frame to capture.
    if (panelOpen && activeTab() === t) snap();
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
    wc.loadURL(ERRORPAGE + "#" + enc({ ...t.failed, lang: lang() })).catch(() => {});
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
        gone(s);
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
      gone(from);
    }
  }
}
/** A Desk has closed. When it was the last private one, everything private Desks did is forgotten. */
function gone(s) {
  shotsSent.delete(s.key);
  order = order.filter((key) => key !== s.key);
  if (!isPrivate(s.profile) || [...spaces.values()].some((x) => isPrivate(x.profile))) return;
  for (let i = closed.length - 1; i >= 0; i--) if (isPrivate(closed[i].profile)) closed.splice(i, 1);
  forgetPrivate();
}
/** Where the user's own pages (history, Settings, the introduction) open: here, unless this Desk is an agent's or
 *  private. */
const ownDesk = () => {
  const s = spaces.get(current);
  return s.look || s.muted || isPrivate(s.profile) ? HOME : current;
};
const addSpace = (name, profile = "Default") => {
  const s = {
    key: nextSpace++,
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
        win.contentView.addChildView(cursor);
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
  placeCursor();
}

// ---- the agent's pointer, over the page it is working in ---------------------------------
// A small see-through view of its own (ui/cursor.html), never part of the page, so it is in no screenshot an agent
// takes. It glides from point to point on a slight arc; the page it shows leans the arrow into the move.
const CURSOR = { w: 250, h: 80, tipX: 20, tipY: 18 };
let cursorAt = null, cursorGlide = null, cursorKey = null;
function cursorTarget() {
  const s = spaces.get(current), t = activeTab();
  if (panelOpen || !s?.cursor || s.look?.state !== "agent" || !t || t.full || t.wc.isDestroyed()) return null;
  const b = t.view.getBounds(), z = t.wc.getZoomFactor();
  const x = Math.min(b.x + b.width, Math.max(b.x, b.x + s.cursor.x * z));
  const y = Math.min(b.y + b.height, Math.max(b.y, b.y + s.cursor.y * z));
  return { x, y };
}
/** `glide` when the agent has just moved: travel there. Otherwise only follow the window (or hide). */
function placeCursor(glide) {
  if (!cursor || cursor.webContents.isDestroyed()) return;
  const to = cursorTarget();
  const put = (p) =>
    cursor.setBounds({
      x: Math.round(p.x - CURSOR.tipX),
      y: Math.round(p.y - CURSOR.tipY),
      width: CURSOR.w,
      height: CURSOR.h,
    });
  if (!to) {
    clearInterval(cursorGlide);
    cursorGlide = null;
    cursorAt = null;
    return void cursor.setVisible(false);
  }
  if (cursorKey !== current || !cursorAt) {
    cursorKey = current;
    cursor.webContents.send("cursor", {
      label: spaces.get(current).cursorLabel || "",
      moving: false,
      still: prefs.still,
    });
  }
  if (cursorGlide && !glide) return;
  const from = cursorAt;
  const far = from ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
  clearInterval(cursorGlide);
  cursorGlide = null;
  if (!glide || !from || far < 2 || prefs.still) {
    cursorAt = to;
    put(to);
    return void cursor.setVisible(true);
  }
  const ms = Math.min(720, 280 + far * 0.55), lift = Math.min(36, far * 0.12), start = Date.now();
  cursor.webContents.send("cursor", { moving: true });
  cursorGlide = setInterval(() => {
    const k = Math.min(1, (Date.now() - start) / ms), e = 1 - (1 - k) ** 4;
    cursorAt = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - Math.sin(Math.PI * e) * lift };
    put(cursorAt);
    if (k < 1) return;
    clearInterval(cursorGlide);
    cursorGlide = null;
    cursor.webContents.send("cursor", { moving: false });
  }, 16);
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
  return { id: p.id, name: p.name, color: p.color, private: !!p.private };
};
/** The pictures the interface already has, so each is sent to it once. */
const shotsSent = new Map();
function shotFor(key, shot) {
  if (shotsSent.get(key) === shot) return undefined;
  shotsSent.set(key, shot);
  return shot;
}
/** A preview can arrive after a tab switch. Never display it under another tab's title. */
function preview(s, tab, remote) {
  if (!tab) return null;
  const matches = (picture) => picture?.tabId === tab.id && picture.url === tab.url;
  const local = matches(s.thumb) ? s.thumb.data : null;
  const live = matches(remote) ? remote.thumb : null;
  return s.look?.state === "agent" ? live || local : local || live;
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
      shot: shotFor(s.key, preview(s, t, c)),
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
    profiles: profiles.map((p) => ({ ...p, isDefault: p.id === "Default", spaces: usedBy(p.id) })),
    private: profileInfo(PRIVATE.id),
    palette: PALETTE,
    radius: PAGE_RADIUS,
    still: prefs.still,
    canStar: !!markKey(t),
    starred: !!markKey(t) && bookmarks.has(markKey(t)),
    engine: prefs.engine,
    ask: question(),
    over: overlay && raised && !!win && win.contentView.children.at(-1) === shell,
    downloads: downloads.map(({ id, name, got, total, state }) => ({ id, name, got, total, state })),
    extensions: isPrivate(s.profile) ? 0 : extensionsInfo().filter((x) => x.enabled).length,
    panel: panelOpen ? { cards: cards(), hint: panelData.hint || "" } : null,
    mac: process.platform === "darwin",
  });
  if (bar && !bar.webContents.isDestroyed()) {
    bar.webContents.send("state", { look: s.look, moved: barPos.x !== 0.5 || barPos.up !== 0, still: prefs.still });
  }
}
/** Keep the page drawn under the overview until its preview is ready. A new renderer may not have
 *  submitted a frame yet, so retry briefly without extending the overview's opening deadline. */
async function snap() {
  const t = activeTab();
  if (!t?.url || t.keep || t.wc.isDestroyed()) return;
  const s = spaces.get(t.space);
  const stillSelected = () => s.active === t.id && !t.wc.isDestroyed();
  t.keep = true;
  try {
    if (panelOpen) t.view.setVisible(true);
    for (const delay of [0, 80, 200]) {
      if (delay) await pause(delay);
      if (!stillSelected()) return;
      const url = t.url;
      const img = await t.wc.capturePage().catch(() => null);
      if (!stillSelected()) return;
      if (!img || img.isEmpty() || t.url !== url) continue;
      s.thumb = {
        tabId: t.id,
        url,
        data: "data:image/jpeg;base64," + img.resize({ width: 760, quality: "good" }).toJPEG(74).toString("base64"),
      };
      return;
    }
  } finally {
    t.keep = false;
    layout();
    if (panelOpen) push();
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let panelMoving, panelPending = false;
// A shortcut arriving mid-transition must wait for the visible panel before changing it again.
async function setPanel(on, instant) {
  while (panelMoving) await panelMoving;
  if (on === panelOpen) return;
  panelMoving = changePanel(on, instant).finally(() => {
    panelMoving = null;
  });
  await panelMoving;
}

/** `instant` when our own page has already played its way out (a card growing into the page). */
async function changePanel(on, instant) {
  if (on) {
    // Give the overview a picture to animate, without holding it up for a slow page.
    await Promise.race([snap(), pause(180)]);
  } else if (!instant) {
    shell.webContents.send("panelLeaving");
    await pause(170);
  }
  panelOpen = on;
  overlay = false;
  clearInterval(panelTimer);
  dismiss();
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
  // Send the visible toolbar before any follow-up focusAddress message.
  pushNow();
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
  userAsked();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
}
const manageProfiles = async () => {
  await setPanel(true);
  shell.webContents.send("openProfiles");
};

// ---- an extension's pop-up, under the toolbar button, in the profile of the Desk on screen -----------------
let popup = null;
function openPopup(id, at) {
  const u = pageOf(id, "popup");
  if (!u || !win) return;
  popup?.destroy();
  const area = win.getContentBounds();
  const right = area.x + Math.round((at?.x || 0) + (at?.w || 0));
  const top = area.y + Math.round(at?.y || TOP) + 6;
  const p = new BrowserWindow({
    parent: win,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    roundedCorners: true,
    width: 320,
    height: 120,
    x: right - 320,
    y: top,
    webPreferences: { session: sessionOf(spaces.get(current).profile), sandbox: true, contextIsolation: true },
  });
  popup = p;
  // Sized to what the pop-up draws, as Chrome does (within its limits), and gone as soon as the user looks away.
  const fit = async () => {
    const [w, h] = await p.webContents.executeJavaScript(
      "[document.documentElement.scrollWidth, document.documentElement.scrollHeight]",
    ).catch(() => [320, 120]);
    if (p.isDestroyed()) return;
    const width = Math.min(800, Math.max(25, w)), height = Math.min(600, Math.max(25, h));
    p.setBounds({ x: right - width, y: top, width, height });
  };
  p.webContents.once("did-finish-load", async () => {
    await fit();
    if (p.isDestroyed()) return;
    userAsked();
    p.show();
    setTimeout(fit, 250);
  });
  p.on("blur", () => !p.isDestroyed() && p.destroy());
  p.on("closed", () => popup === p && (popup = null));
  p.loadURL(u).catch(() => p.destroy());
}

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
  /** The agent's pointer in Desk `groupId`: moved to { x, y } (page pixels), pressed, or doing `label`. */
  async cursor(groupId, m) {
    const s = spaces.get(groupId);
    if (!s || !m || typeof m !== "object") return false;
    const here = groupId === current && !!cursorAt;
    if (Number.isFinite(m.x) && Number.isFinite(m.y)) {
      s.cursor = { x: m.x, y: m.y };
      if (groupId === current) placeCursor(true);
    }
    if (typeof m.label === "string") {
      s.cursorLabel = m.label.slice(0, 80);
      if (here) cursor.webContents.send("cursor", { label: s.cursorLabel });
    }
    if (m.press && here) cursor.webContents.send("cursor", { press: true });
    return true;
  },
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
    return [...profiles, PRIVATE].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isDefault: p.id === "Default",
      isPrivate: !!p.private,
    }));
  },
};
ipcMain.handle("spaces", (e, fn, args) => {
  if (!bridge || e.sender !== bridge.webContents || !Object.hasOwn(api, fn)) throw new Error("refused");
  return api[fn](...(args || []));
});

// ---- what the user does in our own pages --------------------------------------------
const act = {
  async newTab() {
    await setPanel(false);
    const tab = await addTab(current, newTabUrl(spaces.get(current).profile));
    if (tab !== activeTab() || panelOpen) return;
    shell.webContents.focus();
    shell.webContents.send("focusAddress");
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
      dismiss();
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
    toggleBookmark(activeTab());
    push();
  },
  history() {
    const key = ownDesk();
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
    shell.webContents.send("suggest", suggest(text, current));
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
    const key = ownDesk();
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
  toggle(look = spaces.get(current).look) {
    if (look && look.id === spaces.get(current).look?.id) {
      host({ type: "toggle", groupId: current, expectedState: look.state });
    }
  },
  /** Take over, or hand back, a Desk straight from its card in the overview. */
  toggleSpace({ key, state }) {
    if (state !== "done" && spaces.get(key)?.look?.state === state) {
      host({ type: "toggle", groupId: key, expectedState: state });
    }
  },
  stop(id = spaces.get(current).look?.id) {
    if (id != null && id === spaces.get(current).look?.id) {
      host({ type: "stop", groupId: current });
    }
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
    renameProfile(arg);
  },
  colorProfile(arg) {
    colorProfile(arg);
  },
  deleteProfile(id) {
    removeProfile(id).catch((e) => {
      shell.webContents.send("notice", e.message);
      push();
    });
  },
  /** The extensions button: each extension that is on, to open its pop-up; then a way to Settings. */
  extMenu(at) {
    const s = spaces.get(current);
    if (isPrivate(s.profile)) return;
    const icon = (x) => x.icon && nativeImage.createFromDataURL(x.icon).resize({ width: 16, height: 16 });
    Menu.buildFromTemplate([
      ...extensionsInfo().filter((x) => x.enabled).map((x) => ({
        label: x.name,
        icon: icon(x) || undefined,
        click: () => (x.popup ? openPopup(x.id, at) : RUN.extensionOptions(x.id)),
      })),
      { type: "separator" },
      { label: T("extManage"), click: () => act.settings("extensions") },
    ]).popup({ window: win, x: Math.round(at?.x || 0), y: Math.round(at?.y || 0) + 4 });
  },
  /** The menu behind the profile picture, as in Chrome: profiles, then history, downloads and settings. */
  profileMenu() {
    const me = profileOf(spaces.get(current).profile);
    const no = { registerAccelerator: false };
    Menu.buildFromTemplate([
      { label: me.name, enabled: false },
      { type: "separator" },
      ...profiles.map((p) => ({ label: T("mNewSpaceInName", p.name), click: () => act.newSpace(p.id) })),
      { label: T("mNewPrivate"), accelerator: "CmdOrCtrl+Shift+P", ...no, click: () => act.newSpace(PRIVATE.id) },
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
      label: T("mSearchFor", prefs.engine, picked.length > 28 ? picked.slice(0, 28) + "…" : picked),
      click: () => addTab(away, searchUrl(picked)),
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
        { label: L("mNewPrivate"), accelerator: "CmdOrCtrl+Shift+P", click: () => act.newSpace(PRIVATE.id) },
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
            checked: name === prefs.engine,
            click: () => {
              prefs.engine = name;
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
  shell.webContents.loadFile(path.join(UI, "shell.html"), { query: { lang: lang() } });
  bar.webContents.loadFile(path.join(UI, "bar.html"), { query: { lang: lang() } });
}
/** Say everything again in another language: menus, our own pages, and the browser's own pages open in tabs. */
function applyLang() {
  const was = lang();
  resolveLang();
  menu();
  if (was === lang()) return;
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
      t.wc.loadURL(base + "#" + enc({ ...data, lang: lang(), still: prefs.still })).catch(() => {});
    }
  }
}
// ---- Settings: what the settings page may read and change ---------------------------------------------
function settingsState() {
  const cmd = path.join(os.homedir(), ".local", "bin", "daybreak");
  const lname = I18N.NAMES[I18N.pick(systemLang())];
  return {
    lang: lang(),
    prefs: { ...prefs },
    systemLangName: lname,
    engine: prefs.engine,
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
    imports: chrome.found(),
    importsBlocked: chrome.blocked(),
    extensions: extensionsInfo(),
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
    prefs.engine = v;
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
      forget(p.id);
      for (let i = closed.length - 1; i >= 0; i--) if (closed[i].profile === p.id) closed.splice(i, 1);
    }
    if (arg.cookies) await ses.clearStorageData();
    if (arg.cache) {
      await ses.clearCache();
      forgetIcons();
    }
    return { ok: true };
  },
  setPerm(arg) {
    if (!perms.has(arg?.key) || !["allow", "block"].includes(arg.value)) return;
    perms.set(arg.key, arg.value);
    savePerms();
  },
  forgetPerm(key) {
    perms.delete(key);
    savePerms();
  },
  forgetAllPerms() {
    perms.clear();
    savePerms();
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
  /** Bring a profile over from another browser. `into` is one of ours, or "new" for a profile named after it. */
  async importBrowser(arg) {
    const from = chrome.found().find((p) => p.id === arg?.id);
    if (!from) throw new Error("no such profile");
    const what = Object.fromEntries(["cookies", "bookmarks", "history", "extensions"].map((k) => [k, !!arg.what?.[k]]));
    userAsked(); // macOS may ask for the browser's key
    const got = await chrome.read(from.id, what);
    const p = arg.into === "new" ? addProfile(from.name) : profiles.find((x) => x.id === arg.into);
    if (!p) throw new Error("no such profile");
    const ses = sessionOf(p.id);
    let cookies = 0;
    for (let i = 0; i < got.cookies.length; i += 200) {
      const ok = await Promise.all(got.cookies.slice(i, i + 200).map((c) => ses.cookies.set(c).then(() => 1, () => 0)));
      cookies += ok.reduce((a, b) => a + b, 0);
    }
    await ses.cookies.flushStore();
    importPlaces(p.id, got);
    let extensions = 0;
    for (const x of got.extensions) {
      try {
        await addExtension(x.dir, { copy: true, enabled: x.enabled, id: x.id });
        extensions++;
      } catch {}
    }
    return {
      cookies,
      bookmarks: got.bookmarks.length,
      history: got.history.length,
      extensions,
      noKey: got.noKey,
      profile: p.id,
    };
  },
  /** Quit and open again, which Full Disk Access needs before it applies. Opened the way Finder opens apps, so the new
   *  copy answers to macOS for itself whoever started this one. */
  relaunch() {
    const bundle = path.resolve(app.getPath("exe"), "..", "..", "..");
    if (!bundle.endsWith(".app")) return;
    userAsked();
    spawn("/bin/sh", ["-c", 'sleep 1.5; open -a "$0"', bundle], { detached: true, stdio: "ignore" }).unref();
    app.quit();
  },
  /** Where macOS gives an app Full Disk Access, which reading a protected browser's data needs. */
  openDiskAccess() {
    userAsked();
    desktop.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles");
  },
  newDesk(id) {
    act.newSpace(String(id));
  },
  async loadExtension() {
    userAsked();
    const r = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
    if (r.canceled || !r.filePaths[0]) return;
    try {
      await addExtension(r.filePaths[0]);
    } catch (e) {
      return { error: e.message };
    }
  },
  async setExtension(arg) {
    await setEnabled(String(arg?.id), !!arg?.on);
  },
  removeExtension(id) {
    removeExtension(String(id));
  },
  extensionOptions(id) {
    const u = pageOf(String(id), "options");
    if (u) addTab(ownDesk(), u).catch(() => {});
  },
  copy(text) {
    clipboard.writeText(String(text || "").slice(0, 500));
  },
  showIntro() {
    addTab(ownDesk(), welcomeUrl()).catch(() => {});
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
  cursor = ours();
  cursor.setBackgroundColor("#00000000");
  cursor.setVisible(false);
  cursor.webContents.loadFile(path.join(UI, "cursor.html"));
  bar.setBackgroundColor("#00000000");
  shell.setBackgroundColor("#00000000");
  bar.setVisible(false);
  win.contentView.addChildView(shell);
  win.contentView.addChildView(bar);
  win.contentView.addChildView(cursor);
  for (const v of [shell, bar, cursor]) v.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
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
  const saved = loadPrefs();
  if (saved?.barPos && Number.isFinite(saved.barPos.x) && Number.isFinite(saved.barPos.up)) {
    barPos = { x: saved.barPos.x, up: saved.barPos.up };
  }
  nativeTheme.themeSource = prefs.theme;
  loadProfiles();
  loadPlaces();
  loadExtensions();
  menu();
  openWindow();
  bridge = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, "bridge-preload.cjs"), sandbox: true, contextIsolation: true },
  });
  await bridge.loadFile(path.join(__dirname, "bridge.html"));
  sessionOf("Default");
  await extensionsReady.get("Default"); // so the pages opening now already have them
  await restore();
});
