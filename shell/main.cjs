// The browser itself: one window whose tab strip, toolbar, Desk overview and control bar are our own pages (ui/),
// with each tab a WebContentsView underneath. The daemon (src/host.mjs) starts this with a debugging pipe and drives
// Desks through the hidden bridge page, exactly as it drives the extension in the Chrome build.
const {
  app,
  BaseWindow,
  BrowserWindow,
  WebContentsView,
  ipcMain,
  clipboard,
  nativeTheme,
  dialog,
  shell: desktop,
} = require("electron");
const { createAgentOverlay } = require("./lib/agent-overlay.cjs");
const { createDeskMenu } = require("./lib/desk-menu.cjs");
const { createGlass } = require("./lib/glass.cjs");
const { tabLayout, validTabWidth, fitPage } = require("./lib/tab-layout.cjs");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");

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
  keepErrors,
  HOME,
  tabs,
  tabOf,
  spaces,
  ui,
} = require("./lib/shared.cjs");
const { ENGINES, prefs, loadPrefs, lang, T, resolveLang, userAsked } = require(
  "./lib/prefs.cjs",
);
const {
  PALETTE,
  profiles,
  PRIVATE,
  isPrivate,
  isOwn,
  forgetPrivate,
  profileOf,
  findProfile,
  usedBy,
  loadProfiles,
  partitionOf,
  sessionOf,
  openMediaAccess,
  answer,
  leavePage,
  question,
  siteAccess,
  setAccess,
  downloads,
  downloadItems,
  addProfile,
  renameProfile,
  colorProfile,
  removeProfile,
} = require("./lib/profiles.cjs");
const {
  bookmarks,
  bookmarksFor,
  loadPlaces,
  visited,
  markKey,
  toggleBookmark,
  removeBookmark,
  company,
  suggest,
  toUrl,
  newTabUrl,
  historyUrl,
  command,
} = require("./lib/places.cjs");
const { findIcon, iconData } = require("./lib/icons.cjs");
const { cards, counts, isNewTab, profileInfo, shotsSent, tabInfo } = require("./lib/desk-info.cjs");
const { createMenus } = require("./lib/menus.cjs");
const { serveSettings } = require("./lib/settings.cjs");
const { createHints } = require("./lib/hints.cjs");
const { wake, resumeAll, watchIdle } = require("./lib/sleep.cjs");
const { saving, batteryLevel, setBatteryLevel, refuseSaver, watchPower } = require("./lib/saver.cjs");
const {
  loadExtensions,
  storeOffer,
  addFromStore,
  tabOpened,
  tabShown,
  attach,
  runningNames,
  serveIcons,
  enabledExtensionCount,
} = require("./lib/extensions.cjs");

const PRELOAD = path.join(__dirname, "preload.cjs");
const SETTINGS_PRELOAD = path.join(__dirname, "settings-preload.cjs");
const FRAME = 4;
/** The control bar's view: how wide, and the room it leaves around the bar, above and below together. */
const BAR = { w: 580, room: 24 };
/** How long the control bar's own page takes to play it out, in ms, before its view is switched off. */
const BAR_LEAVE = 160;
// An agent's page sits inside an even edge, its corners following the window's own (rounder since macOS 26).
const PAGE_RADIUS = process.platform === "darwin" && Number(os.release().split(".")[0]) >= 25 ? 12 : 6;

app.userAgentFallback = app.userAgentFallback.replace(/ (Electron|daybreak|DayBreak)\/\S+/g, ""); // sites refuse logins from embedded browsers
// The daemon's debugging pipe would otherwise mark every page as driven by automation (navigator.webdriver), the
// user's own browsing included, and many sites turn such a browser away.
app.commandLine.appendSwitch("disable-blink-features", "AutomationControlled");
// One idle page process is kept warm, so a new tab or a jump to another site starts at once instead of waiting for a
// process to launch. Electron only keeps one when asked.
app.commandLine.appendSwitch("enable-features", "SpareRendererForSitePerProcess");
/** The languages a page reads (navigator.languages: the browser's locale, then the Mac's preferred ones), so the
 *  header every request carries says the same. */
const acceptLanguages = () => [...new Set([app.getLocale(), ...app.getPreferredSystemLanguages()])].join(",");
app.setName("DayBreak");
if (HIDDEN && app.dock) app.dock.hide();
if (process.env.DAYBREAK_PROFILE) app.setPath("userData", process.env.DAYBREAK_PROFILE);
keepErrors();

let win, shell, bar, desks, barUp = false, barLeaving, agentOverlay, bridge, quitting = false;
/** The glass under our own page's lists and under the control bar, the menu of Desks, and where in its view the bar is.
 *  The view is as tall as the bar, which grows with what an agent says, so the page around it stays clickable. */
let shellGlass, barGlass, deskMenu, pill = null, barTall = 76;
/** Each time an agent takes over the Desk in front is a turn of its own. */
let turns = 0;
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
  ses.on("preconnect", (_, url) => warm(ses, url)); // a page's own hint of where it will fetch from is left to us
  extensionsReady.set(p.id, attach(p, ses, extensionBrowser(p.id)));
};
ui.notice = (text, action) =>
  shell && !shell.webContents.isDestroyed() && shell.webContents.send("notice", { text, action });
const saveUi = () => writeJson("ui.json", { barPos, ...prefs });

// ---- talking to the daemon -----------------------------------------------------
let changedTimer;
const host = (msg) => {
  if (bridge && !bridge.isDestroyed()) bridge.webContents.send("host", msg);
};
/** A Desk that agents may not use is the user's, whatever the daemon last said of it. */
const closedLook = ({ id, name }) => ({ id, name, state: "done", by: "user" });
// Only the main Desk survives a restart. Other Desk keys may be reused in the next session.
function setDeskAccess({ key, allowed }) {
  const s = spaces.get(key);
  if (!s || typeof allowed !== "boolean") throw new Error("invalid Desk or access setting");
  if (allowed === !s.agentBlocked) return;
  s.agentBlocked = !allowed;
  if (key === HOME) {
    prefs.homeAgentAccess = allowed;
    saveUi();
  }
  if (!allowed) {
    s.cursor = s.cursorLabel = null;
    if (s.look) s.look = closedLook(s.look);
  }
  host({ type: "deskAccess", groupId: key, on: allowed });
  layout();
  push();
}
const changed = () => {
  clearTimeout(changedTimer);
  changedTimer = setTimeout(() => host({ type: "changed" }), 80);
  remember();
};

// ---- the user's own tabs come back after a restart ---------------------------------
let saveTimer, saveAt = Infinity;
const skillInstalled = () => fs.existsSync(path.join(os.homedir(), ".agents", "skills", "daybreak", "SKILL.md"));
const welcomeUrl = () => WELCOME + "#" + enc({ skillInstalled: skillInstalled(), lang: lang(), still: prefs.still });
function remember(within = 500) {
  const at = Date.now() + within;
  if (HIDDEN || quitting || at >= saveAt) return;
  clearTimeout(saveTimer);
  saveAt = at;
  saveTimer = setTimeout(() => {
    saveAt = Infinity;
    if (quitting) return;
    const home = spaces.get(HOME);
    const list = home.tabIds.map((id) => tabs.get(id)).filter((t) => /^https?:/.test(t?.url || ""));
    if (!list.length) return; // never forget everything because the last page happened to be closing
    writeJson("tabs.json", {
      urls: list.map((t) => t.url),
      titles: list.map((t) => t.title || ""),
      active: list.findIndex((t) => t.id === home.active),
    });
  }, within);
}
async function restore() {
  const saved = readJson("tabs.json");
  const urls = prefs.startup === "newtab"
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
  // Only the tab that will be on screen gets its page now, the others when first chosen, so many tabs cost nothing at
  // start.
  const want = Math.max(0, Math.min(urls.length - 1, saved.active | 0));
  const titles = Array.isArray(saved.titles) && saved.titles.length === saved.urls.length ? saved.titles : [];
  for (const [i, u] of urls.entries()) await addTab(HOME, u, { later: i !== want, title: titles[i] });
  if (first) await addTab(HOME, first);
}

/** The tab's icon, fetched with its own logins; dropped if the tab has gone to another site meanwhile. */
async function loadIcon(t, urls) {
  const page = t.url;
  const icon = await findIcon(t.wc, page, urls, !isPrivate(spaces.get(t.space)?.profile));
  if (!icon || !tabs.has(t.id) || !t.url.startsWith(new URL(page).origin)) return;
  t.fav = icon.data;
  t.favUrl = icon.url;
  push();
}
/**
 * Opens a connection to the site of `url` before its page is asked for. Finding the site and greeting it can take
 * longer than fetching the page, a second or more on a slow line; a page that is asked for next finds that done.
 */
function warm(ses, url) {
  const site = /^https?:/.test(url) && URL.parse(url)?.origin;
  if (site) ses.preconnect({ url: site, numSockets: 1 });
}
/** A page of `url` is likely next in this session, or on its way: its site is greeted, and those it fetched from. */
function expect(ses, profile, url) {
  for (const site of [url, ...company(profile, url)]) warm(ses, site);
}

// ---- tabs ----------------------------------------------------------------------
let nextTab = 1;
/** Add a tab to a Desk. `adopt` is a page the browser already made for a popup. One for `later` has no page until it is
 *  first chosen, and goes by `title` until then: a page holds a process of its own even while it is empty. */
async function addTab(spaceKey, url, { activate = true, adopt, settings, later, title } = {}) {
  const s = spaces.get(spaceKey);
  if (!s) throw new Error("no such Desk");
  if (settings && (s.muted || s.look)) throw new Error("not in an agent's Desk");
  const t = {
    id: nextTab++,
    space: spaceKey,
    title: "",
    url: "",
    fav: "",
    loading: false,
    layer: "under",
    leftAt: Date.now(),
  };
  tabs.set(t.id, t);
  s.tabIds.push(t.id);
  if (later) Object.assign(t, { url, title: title || url, pending: () => openPage(t, url) });
  else {
    openPage(t, url, { adopt, settings });
    if (activate || s.active == null) s.active = t.id;
  }
  layout();
  push();
  changed();
  return t;
}
/** Gives a tab its page, which begins to load `url`. */
function openPage(t, url, { adopt, settings } = {}) {
  const s = spaces.get(t.space);
  const view = new WebContentsView(
    adopt ? { webContents: adopt } : {
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        session: sessionOf(s.profile),
        ...((settings || url?.startsWith(WELCOME)) && { preload: SETTINGS_PRELOAD }),
      },
    },
  );
  const wc = view.webContents;
  Object.assign(t, { view, wc, targetId: wc.getOrCreateDevToolsTargetId() });
  view.setVisible(false);
  view.setBackgroundColor("#ffffff");
  if (s.muted && prefs.muteAgents) wc.setAudioMuted(true); // an agent's pages make no sound (unless Settings say otherwise)
  if (win) {
    win.contentView.addChildView(view, 0);
    // Extensions see every page as a tab, except Settings, whose powers none of them may reach.
    if (!settings) tabOpened(wc, win);
  }
  const touch = () => {
    t.url = wc.getURL();
    t.title = wc.getTitle();
    push();
    changed();
  };
  // Some pages change their title every second. Whoever wants to know it asks for it.
  wc.on("page-title-updated", () => {
    t.title = wc.getTitle();
    push();
    remember(30000);
  });
  wc.on("did-navigate", () => {
    leavePage(t);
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
    if (t.paused) wake(t);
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
    if (!main || code === -3 || !sp || !isOwn(sp) || !/^https?:/.test(link || "")) return;
    t.failed = { url: link, code, desc };
    wc.loadURL(ERRORPAGE + "#" + enc({ ...t.failed, lang: lang() })).catch(() => {});
  });
  wc.on("audio-state-changed", () => push());
  // A link the pointer rests on is likely the next page.
  let aim;
  wc.on("update-target-url", (_, link) => {
    clearTimeout(aim);
    if (link && !saving()) {
      aim = setTimeout(() => wc.isDestroyed() || expect(wc.session, spaces.get(t.space).profile, link), 100);
    }
  });
  // A page on its way: what it will fetch from is known from last time, and greeted while the page itself is fetched.
  for (const step of ["did-start-navigation", "did-redirect-navigation"]) {
    wc.on(step, (e) => e.isMainFrame && !e.isSameDocument && expect(wc.session, spaces.get(t.space).profile, e.url));
  }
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
  wc.on("context-menu", (_, p) => menus.page(t, p));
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
  if (!adopt && url) wc.loadURL(url).catch(() => {});
  rest(t);
}
/** The pages a script is using, by their targets. */
const inUse = new Set();
const works = (t) => !!t.keep || inUse.has(t.targetId);
/** A page in the background may rest: nothing of it is drawn, and its timers slow down. One that works never does. */
function rest(t) {
  const busy = works(t);
  if (t.busy === busy || t.wc.isDestroyed()) return;
  t.busy = busy;
  t.wc.setBackgroundThrottling(!busy);
}
function dropTab(id) {
  const t = tabs.get(id);
  if (!t) return;
  tabs.delete(id);
  inUse.delete(t.targetId);
  leavePage(t);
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
    if (t.view && win && !win.isDestroyed()) win.contentView.removeChildView(t.view);
  } catch {}
  layout();
  push();
  changed();
}
const closed = [];
function closeTab(id) {
  const t = tabs.get(id);
  if (t?.pending) dropTab(id);
  else if (t && !t.wc.isDestroyed()) t.wc.close({ waitForBeforeUnload: false });
}
function moveTab(t, key) {
  const from = spaces.get(t.space), to = spaces.get(key);
  if (!to || from === to || from.profile !== to.profile) return; // a page cannot change logins
  wake(t);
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
  for (const sent of Object.values(shotsSent)) sent.delete(s.key);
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
/**
 * What chrome.tabs and chrome.windows do here. An extension opens its pages in the user's own Desk of its profile,
 * never in an agent's, and a window it asks for is a tab there: the browser has the one window.
 */
const extensionBrowser = (profile) => {
  const open = async (url, activate) => {
    const here = spaces.get(current);
    const own = (s) => s.profile === profile && !s.look && !s.muted;
    const desk = own(here) ? here : [...spaces.values()].find(own);
    if (!desk) throw new Error("no Desk of this profile is open");
    return (await addTab(desk.key, url || newTabUrl(profile), { activate })).wc;
  };
  return {
    createTab: async ({ url, active = true }) => [await open(url, active), win],
    async createWindow({ url }) {
      for (const [i, u] of [url].flat().entries()) await open(u, i === 0);
      return win;
    },
    selectTab: (wc) => act.selectTab(tabOf(wc)?.id),
    removeTab: (wc) => closeTab(tabOf(wc)?.id),
    // A tab's place in its Desk; and of a page of our own, a file on this computer, only what the user sees of it.
    assignTabDetails(details, wc) {
      const t = tabOf(wc);
      if (!t) return;
      details.index = spaces.get(t.space).tabIds.indexOf(t.id);
      if (!internal(details.url) && !details.url.startsWith(NEWTAB)) return;
      const { title, url } = tabInfo(t);
      Object.assign(details, { title, url: url || "chrome://newtab/" });
    },
  };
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
let strip;
function barBookmarks(s) {
  if (!prefs.verticalTabs || !prefs.bookmarkBar || !s || s.muted || s.look || isPrivate(s.profile)) return [];
  return bookmarksFor(s.profile);
}
const trafficLightPosition = () => ({ x: 14, y: prefs.verticalTabs ? 19 : 13 });
/** With the tabs at the side the window is glass around the page, as macOS draws it: the desktop shows through. */
function dressWindow() {
  if (process.platform !== "darwin") return;
  win.setWindowButtonPosition(trafficLightPosition());
  win.setVibrancy(prefs.verticalTabs ? "sidebar" : null);
}
function setVerticalTabs(on) {
  prefs.verticalTabs = on;
  dressWindow();
  layout();
  menus.menuBar();
}
function toggleTabPosition() {
  setVerticalTabs(!prefs.verticalTabs);
  saveUi();
  push();
  for (const t of tabs.values()) {
    if (t.settings && !t.wc.isDestroyed()) t.wc.send("settings:active");
  }
}
function showPage(t, visible) {
  if (visible === !!t.visible) return;
  t.view.setVisible(visible);
  if (visible && t.paused) wake(t);
  t.visible = visible;
}
function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const s = spaces.get(current);
  const next = tabLayout(prefs, w, barBookmarks(s).length > 0);
  if (strip && (next.left !== strip.left || next.top !== strip.top || next.max !== strip.max)) {
    deskMenu.close(); // the button it hangs from has moved
    push();
  }
  strip = next;
  const { left, gutter } = strip;
  shell.setBounds({ x: 0, y: 0, width: w, height: h });
  for (const t of tabs.values()) {
    // A page a script is using out of sight must still be a real, drawn page with a real size (a hidden view has no
    // viewport at all), so it stays in place underneath our own interface. Other background tabs are simply hidden.
    const desk = spaces.get(t.space), own = desk?.look;
    // Agent pages keep their viewport even when the visible Desk has a bookmark bar.
    const top = own && strip.toolbar ? strip.toolbar : strip.top;
    const e = own && own.state !== "done" ? FRAME : 0;
    const front = t.space === current && s.active === t.id;
    const on = !panelOpen && front;
    const full = on && t.full;
    // The one in front has a page also under the overview: the shortcuts are for that page.
    if (on || (front && t.pending)) wake(t);
    if (t.pending) continue;
    fitPage(
      t,
      full ? { x: 0, y: 0, width: w, height: h } : {
        x: left + e,
        y: top + e,
        width: Math.max(1, w - left - gutter - 2 * e),
        height: Math.max(1, h - top - gutter - 2 * e),
      },
      full ? 0 : e ? agentRadius() : gutter && PAGE_RADIUS,
    );
    const layer = on ? "over" : "under";
    if (t.layer !== layer) {
      t.layer = layer;
      raised = false;
      if (on) {
        t.usedAt = Date.now();
        tabShown(t.wc);
        win.contentView.addChildView(t.view);
        barGlass.raise();
        deskMenu.raise();
      } else win.contentView.addChildView(t.view, 0);
    }
    if (t.visible && !on) t.leftAt = Date.now();
    showPage(t, on || works(t));
  }
  const showBar = !!barLook();
  const changedBar = showBar !== barUp;
  barUp = showBar;
  placeBar(w, h);
  if (changedBar) {
    clearTimeout(barLeaving);
    // A view that is switched off simply vanishes, so its page is told first and plays the bar out.
    tellBar();
    if (showBar) bar.setVisible(true);
    else barLeaving = setTimeout(() => win.isDestroyed() || bar.setVisible(false), BAR_LEAVE);
  }
  // Suggestions and lists hang below the toolbar, over the page: for that moment our own page is the top layer
  // (it is see-through there). Otherwise the page is on top, so it gets the mouse.
  if (!overlay) shellGlass.set(null);
  if (overlay && !panelOpen) {
    if (!raised) {
      raised = true;
      shellGlass.raise();
    }
  } else if (raised) {
    raised = false;
    for (const t of tabs.values()) t.layer = null;
    return layout();
  }
  showAgent();
}

/** An agent's page lies four pixels inside its frame. A card's frame has the corners a page of the user's own has. */
const agentRadius = () => strip.gutter ? PAGE_RADIUS - FRAME : PAGE_RADIUS;
// The SDK reports points in page pixels. Keep the tip on its target when the window or zoom changes.
function showAgent(press = false) {
  const s = spaces.get(current), t = activeTab();
  if (s) s.turn = s.look?.state === "agent" ? s.turn ?? ++turns : null;
  if (
    panelOpen || overlay || s?.look?.state !== "agent" || !t || t.full ||
    t.wc.isDestroyed()
  ) {
    return agentOverlay?.(null);
  }
  let point = null;
  if (s.cursor?.tabId === t.id) {
    const b = t.view.getBounds(), z = t.wc.getZoomFactor();
    point = {
      x: b.x + Math.max(0, Math.min(b.width, s.cursor.x * z)),
      y: b.y + Math.max(0, Math.min(b.height, s.cursor.y * z)),
    };
  }
  const controls = bar.getBounds();
  agentOverlay ??= createAgentOverlay(win, PRELOAD);
  agentOverlay({
    tabId: t.id,
    // With the tabs at the side the light keeps to the page: the toolbar above it belongs to another part of the card.
    left: strip.left,
    top: strip.toolbar ?? 0,
    gutter: strip.gutter,
    radius: strip.gutter && agentRadius(),
    point,
    label: s.cursorLabel || T("browsing"),
    still: prefs.still,
    turn: s.turn,
    barX: controls.x + controls.width / 2,
    barY: controls.y + controls.height / 2,
  }, press);
}
/** The task the control bar shows: the one of the Desk in front, unless the overview or a full-screen page covers it. */
function barLook() {
  const look = spaces.get(current)?.look;
  return look && look.state !== "done" && !panelOpen && !activeTab()?.full ? look : null;
}
const barMoved = () => barPos.x !== 0.5 || barPos.up !== 0;
/** Tells the control bar's page what to show. */
function tellBar() {
  if (!bar || bar.webContents.isDestroyed()) return;
  bar.webContents.send("state", { look: barLook(), moved: barMoved(), still: prefs.still });
}
function placeBar(w, h) {
  if (!barUp) return barGlass.set(null);
  const at = barBounds(w, h);
  bar.setBounds(at);
  barGlass.set(pill && { ...pill, x: at.x + pill.x, y: at.y + pill.y });
}
/** How far the control bar can go sideways, and how low. */
const barRoom = (w, h) => ({
  free: Math.max(0, w - strip.left - strip.gutter - BAR.w),
  low: h - strip.gutter - barTall - 2 - FRAME,
});
function barBounds(w, h) {
  const width = Math.min(w - strip.left - strip.gutter, BAR.w);
  const { free, low } = barRoom(w, h);
  const high = Math.min(low, strip.top + 6);
  return {
    x: strip.left + Math.round(free * Math.min(1, Math.max(0, barPos.x))),
    y: Math.round(Math.max(high, low - Math.max(0, barPos.up))),
    width,
    height: barTall,
  };
}
const deskState = () => ({ current, order, said: panelData.spaces || [] });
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
    nav: {
      back: !!t && t.wc.navigationHistory.canGoBack(),
      forward: !!t && t.wc.navigationHistory.canGoForward(),
    },
    strip,
    bookmarks: barBookmarks(s).slice(0, 16).map(({ title, url, fav }) => ({
      title,
      url,
      fav: iconData.get(fav) || "",
    })),
    counts: counts(current),
    profiles: profiles.map((p) => ({ ...p, isDefault: p.id === "Default", spaces: usedBy(p.id) })),
    private: profileInfo(PRIVATE.id),
    palette: PALETTE,
    radius: agentRadius(),
    still: prefs.still,
    saver: saving() ? { level: batteryLevel() } : null,
    store: s.look || s.muted || isPrivate(s.profile) ? null : storeOffer(t?.url),
    canStar: !!markKey(t),
    starred: !!markKey(t) && bookmarks.has(markKey(t)),
    engine: prefs.engine,
    ask: question(),
    access: siteAccess(t),
    over: overlay && raised && !!win && win.contentView.children.at(-1) === shell,
    downloads: downloads.map(({ id, name, got, total, state }) => ({ id, name, got, total, state })),
    extensions: !isPrivate(s.profile) && enabledExtensionCount()
      // Settings is no tab of theirs: with it in front, an extension acts on the tab it last saw (-1).
      ? { partition: partitionOf(s.profile), names: runningNames(), tab: t && !t.settings ? t.wc.id : -1 }
      : null,
    panel: panelOpen ? { cards: cards(shotsSent.overview, deskState()), hint: panelData.hint || "" } : null,
    mac: process.platform === "darwin",
  });
  tellBar();
  if (deskMenu.isOpen()) deskMenu.update();
}
/** Has the daemon send fresh previews and status lines for as long as the Desks are on show, in a window in sight. */
function watchDesks() {
  clearInterval(panelTimer);
  if (!panelOpen && !deskMenu.isOpen()) return;
  host({ type: "panel" });
  const inSight = () => HIDDEN || (!win.isDestroyed() && win.isVisible());
  panelTimer = setInterval(() => inSight() && host({ type: "panel" }), 2500);
}
/** Keep the page drawn under the overview until its preview is ready. A new renderer may not have
 *  submitted a frame yet, so retry briefly without extending the overview's opening deadline. */
async function snap() {
  const t = activeTab();
  if (!t?.url || t.keep || t.wc.isDestroyed()) return;
  const s = spaces.get(t.space);
  if (isPrivate(s.profile)) return;
  const stillSelected = () => s.active === t.id && !t.wc.isDestroyed();
  t.keep = true;
  try {
    // A page that is not being drawn has no frame to capture: one that finished loading under the overview, or one
    // in a window that has not been on screen yet.
    rest(t);
    if (panelOpen) showPage(t, true);
    for (const delay of [0, 80, 200]) {
      if (delay) await pause(delay);
      if (!stillSelected()) return;
      const url = t.url;
      // Switching renderers can leave a capture pending indefinitely. Give the next frame a chance.
      const img = await Promise.race([t.wc.capturePage().catch(() => null), pause(320)]);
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
    rest(t);
    layout();
    if (panelOpen) push();
  }
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Hands the keyboard to our own page and says what for: the address field, the tab search. */
function askShell(what) {
  shell.webContents.focus();
  shell.webContents.send(what);
}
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
  deskMenu.close();
  if (on) {
    // Give the overview a picture to animate, without holding it up for a slow page.
    await Promise.race([snap(), pause(180)]);
  } else if (!instant) {
    shell.webContents.send("panelLeaving");
    await pause(170);
  }
  panelOpen = on;
  overlay = false;
  if (on) agentOverlay?.(null);
  watchDesks();
  if (on) shell.webContents.focus();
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
      askShell("focusAddress");
    }
    return { groupId: s.key, tabId: t.id, profileId: p.id, profileName: p.name };
  },
  async adopt(tabId) {
    const t = tabs.get(tabId);
    if (!t) throw new Error("no such tab");
    if (spaces.get(t.space)?.agentBlocked) throw new Error("Agent access is off for this Desk");
    wake(t);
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
    if (spaces.get(groupId)?.agentBlocked) throw new Error("Agent access is off for this Desk");
    return (await addTab(groupId, url)).id;
  },
  async join(tabIds, groupId) {
    if (spaces.get(groupId)?.agentBlocked) return false;
    for (const id of tabIds) {
      const t = tabs.get(id);
      if (t && !spaces.get(t.space)?.agentBlocked) moveTab(t, groupId);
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
        agentBlocked: !!s.agentBlocked,
        url: t.pending || t.wc.isDestroyed() ? "" : t.wc.getURL(),
        title: t.title,
        targetId: t.targetId,
      };
    });
  },
  async paint(list) {
    for (const s of spaces.values()) s.look = null;
    for (const x of list) {
      const s = spaces.get(x.groupId);
      if (s) {
        s.look = { id: x.id, name: x.name, state: x.state, by: x.by || "user", question: x.question, reason: x.reason };
        if (s.agentBlocked) s.look = closedLook(s.look);
      }
    }
    layout();
    push();
    hints.update();
    return true;
  },
  /** A script begins to use a page, or has let go of it. */
  async use(targetId, on) {
    if (on) inUse.add(targetId);
    else inUse.delete(targetId);
    const t = [...tabs.values()].find((t) => t.targetId === targetId);
    if (!t) return;
    if (on) wake(t);
    rest(t);
    layout();
  },
  async veil() {
    return true;
  }, // the control bar is not part of the page here
  /** The agent's pointer in Desk `groupId`: moved to { x, y } (page pixels), pressed, or doing `label`. */
  async cursor(groupId, m) {
    const s = spaces.get(groupId);
    if (!s || s.agentBlocked || !m || typeof m !== "object") return false;
    if (Number.isFinite(m.x) && Number.isFinite(m.y)) {
      s.cursor = { tabId: s.active, x: m.x, y: m.y };
    }
    if (typeof m.label === "string") s.cursorLabel = m.label.slice(0, 80);
    if (groupId === current) showAgent(!!m.press);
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
const hints = createHints({
  inFront: () => win.isFocused(),
  async open(key) {
    showWindow();
    await act.openSpace(key);
  },
});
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
    askShell("focusAddress");
  },
  closeTab(id) {
    closeTab(id ?? spaces.get(current).active);
  },
  selectTab(id) {
    const t = tabs.get(id);
    if (!t || t.space !== current) return;
    const was = activeTab();
    if (was && was !== t) was.wc.stopFindInPage("clearSelection");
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
    if (!s.tabIds.includes(id)) return;
    act.selectTab(id); // or each neighbour in turn would come to the front, and load, on its way out
    for (const x of [...s.tabIds]) if (x !== id) closeTab(x);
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
  collapseTabs() {
    if (!prefs.verticalTabs) return;
    prefs.collapsedTabs = !prefs.collapsedTabs;
    saveUi();
    layout();
  },
  resizeTabs(width) {
    if (!prefs.verticalTabs || prefs.collapsedTabs || !validTabWidth(width)) {
      return;
    }
    prefs.tabWidth = Math.min(width, strip.max);
    saveUi();
    layout();
  },
  tabMenu: (id) => menus.tab(id),
  copyAddress(id) {
    const t = tabs.get(id ?? activeTab()?.id);
    if (/^https?:/.test(t?.url || "")) clipboard.writeText(t.url);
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
    if (prefs.verticalTabs) layout();
    push();
  },
  bookmarkMenu: (url) => menus.bookmark(url),
  removeBookmark({ profile, url }) {
    removeBookmark(profile, url);
    if (prefs.verticalTabs) layout();
    push();
  },
  /** "Add to DayBreak", on an extension's page in the Chrome Web Store: the user says yes once more, then it is fetched. */
  async addFromStore() {
    const t = activeTab(), offer = storeOffer(t?.url);
    if (offer?.state !== "new") return;
    const name = t.title.replace(/ - [^-]*$/, "");
    userAsked();
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      message: T("storeAdd", name),
      detail: T("storeAddNote"),
      buttons: [T("add"), T("cancel")],
      cancelId: 1,
    });
    if (response === 0) addFromStore(offer.id).catch(() => ui.notice(T("storeFailed", name)));
  },
  allBookmarks: () => menus.bookmarks(),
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
    const found = suggest(text, current);
    shell.webContents.send("suggest", found);
    // Return goes to the site the field is finishing, or to the search engine: both can be greeted now. A half-typed
    // address is no place to call.
    const { profile } = spaces.get(current);
    const next = toUrl(found.complete || text, profile);
    if (!saving() && (found.complete || next.startsWith(ENGINES[prefs.engine]))) {
      expect(sessionOf(profile), profile, next);
    }
  },
  /** `glass` is where on our own page the list stands that hangs over the web page. */
  overlay({ on, glass }) {
    on = on && !panelOpen;
    shellGlass.set(on && glass);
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
    if (!barFrom || !Number.isFinite(arg.dx) || !Number.isFinite(arg.dy)) {
      return;
    }
    const { free, low } = barRoom(w, h);
    const x = free ? Math.min(1, Math.max(0, (barFrom.x - strip.left + arg.dx) / free)) : barPos.x;
    barPos = { x, up: Math.max(0, low - (barFrom.y + arg.dy)) };
    // Near the middle of the bottom edge it settles back where it started.
    if (arg.end) {
      if (Math.abs(barPos.x - 0.5) * free < 28 && barPos.up < 20) barPos = { x: 0.5, up: 0 };
      barFrom = null;
      saveUi();
      push();
    }
    placeBar(w, h);
    showAgent();
  },
  /** The bar's page has drawn itself: where in its view the bar stands. */
  barPill(area) {
    pill = area;
    barTall = area.height + BAR.room;
    placeBar(...win.getContentSize());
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
      x.wc.send("settings:active");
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
  battery(level) {
    setBatteryLevel(level);
    if (saving()) push();
  },
  refuseSaver,
  reload() {
    const t = activeTab();
    if (t) t.loading ? t.wc.stop() : t.wc.reload();
  },
  togglePanel() {
    setPanel(!panelOpen);
  },
  searchTabs() {
    setPanel(false).then(() => askShell("searchTabs"));
  },
  panelShown() {
    if (!panelPending) return;
    panelPending = false;
    layout();
  },
  async openSpace(key) {
    deskMenu.close();
    if (spaces.has(key)) {
      current = key;
      const t = activeTab();
      if (t) wake(t);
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
    if (spaces.get(current).agentBlocked) return ui.notice(T("agentBlocked"));
    if (look && look.id === spaces.get(current).look?.id) {
      host({ type: "toggle", groupId: current, expectedState: look.state });
    }
  },
  /** Take over, or hand back, a Desk straight from its card in the overview. */
  toggleSpace({ key, state }) {
    if (spaces.get(key)?.agentBlocked) return;
    if (state !== "done" && spaces.get(key)?.look?.state === state) {
      host({ type: "toggle", groupId: key, expectedState: state });
    }
  },
  /** What the user says to the question in the control bar; without an answer it is dismissed. */
  reply({ id, question, answer }) {
    if (spaces.get(current).look?.id !== id) return;
    host({ type: "reply", groupId: current, question, answer });
    activeTab()?.wc.focus();
  },
  stop(id = spaces.get(current).look?.id) {
    if (id != null && id === spaces.get(current).look?.id) {
      host({ type: "stop", groupId: current });
    }
  },
  give() {
    if (spaces.get(current).agentBlocked) return ui.notice(T("agentBlocked"));
    const t = activeTab();
    if (t && current === HOME && !t.settings && !internal(t.wc.getURL())) {
      host({ type: "toggle", tabId: t.id, groupId: -1 });
    }
  },
  addProfile,
  renameProfile,
  colorProfile,
  deleteProfile(id) {
    removeProfile(id).catch((e) => {
      ui.notice(e.message);
      push();
    });
  },
  profileMenu: () => menus.main(),
  // ---- the Desk menu
  deskHover: (at) => panelOpen || deskMenu.hover(at),
  deskFocus: (at) => deskMenu.focus(at),
  deskCall: (at) => deskMenu.call(at),
  menuInside: (on) => deskMenu.inside(on),
  menuSize: (height) => deskMenu.size(height),
  menuClose() {
    deskMenu.close();
    shell.webContents.focus();
  },
  menuReady: () => shotsSent.menu.clear(),
  setAccess: (choice) => setAccess(activeTab(), choice),
  openMediaAccess,
  ready() {
    shotsSent.overview.clear();
    if (overlay) {
      overlay = false;
      layout();
    }
    push();
  },
};
/** What the pages of the control bar and of the Desk menu may ask for; the shell may ask for anything. */
const BAR_MAY = ["toggle", "stop", "reply", "ready", "barDrag", "barPill"];
const MENU_MAY = [
  ...["openSpace", "closeSpace", "pin", "cleanUp", "newSpace", "togglePanel"],
  ...["menuInside", "menuSize", "menuClose", "menuReady"],
];
ipcMain.on("ui", (e, name, arg) => {
  const from = (view) => view && e.sender === view.webContents;
  const may = from(shell) || (from(bar) && BAR_MAY.includes(name)) || (from(desks) && MENU_MAY.includes(name));
  if (may && Object.hasOwn(act, name)) act[name](arg);
});

const menus = createMenus({
  win: () => win,
  current: () => current,
  panelOpen: () => panelOpen,
  shellPage: () => shell.webContents,
  act,
  closed,
  host,
  activeTab,
  addTab,
  askShell,
  barBookmarks,
  changed,
  closeTab,
  layout,
  manageProfiles,
  moveTab,
  push,
  saveUi,
  setPanel,
  toggleTabPosition,
});

/** Our own pages (tab strip and control bar) are told the language in their address, and loaded again when it changes. */
function loadOurs() {
  shell.webContents.loadFile(path.join(UI, "shell.html"), { query: { lang: lang() } });
  bar.webContents.loadFile(path.join(UI, "bar.html"), { query: { lang: lang() } });
  desks.webContents.loadFile(path.join(UI, "desks.html"), { query: { lang: lang() } });
}
/** Say everything again in another language: menus, our own pages, and the browser's own pages open in tabs. */
function applyLang() {
  const was = lang();
  resolveLang();
  menus.menuBar();
  if (was === lang()) return;
  loadOurs();
  for (const t of tabs.values()) {
    if (t.pending || t.wc.isDestroyed()) continue;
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
serveSettings({
  win: () => win,
  barMoved,
  act,
  closed,
  menus,
  addTab,
  applyLang,
  layout,
  ownDesk,
  push,
  saveUi,
  setDeskAccess,
  setVerticalTabs,
  showAgent,
  skillInstalled,
  welcomeUrl,
});

/** Energy is saved from now on, or no longer. */
function saverChanged(on) {
  if (!on) resumeAll();
  for (const t of tabs.values()) {
    if (t.url.startsWith(NEWTAB) && !t.wc.isDestroyed()) {
      t.wc.executeJavaScript(`saveEnergy(${on})`).catch(() => {});
    }
  }
  push();
}

function openWindow() {
  win = new BaseWindow({
    width: 1320,
    height: 900,
    minWidth: 640,
    minHeight: 440,
    show: false,
    title: "DayBreak",
    // Said here and not only in dressWindow: a window that was not created as glass never clears its last frame, and
    // the see-through tint piles up into blocks of colour.
    vibrancy: "sidebar",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
  });
  const ours = () =>
    new WebContentsView({ webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true } });
  dressWindow();
  [shell, bar, desks] = [ours(), ours(), ours()];
  for (const v of [shell, bar, desks]) {
    v.setBackgroundColor("#00000000");
    v.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  }
  bar.setVisible(false);
  desks.setVisible(false);
  shellGlass = createGlass(win.contentView, shell);
  barGlass = createGlass(win.contentView, bar);
  deskMenu = createDeskMenu({
    win,
    view: desks,
    opened(on) {
      watchDesks();
      if (on) snap().then(() => deskMenu.isOpen() && deskMenu.update());
    },
    tell: (menu) =>
      desks.webContents.isDestroyed() || desks.webContents.send("state", {
        ...menu,
        desks: menu.mode ? cards(shotsSent.menu, deskState()) : [],
        manyProfiles: profiles.length > 1,
        still: prefs.still,
      }),
  });
  shellGlass.raise();
  barGlass.raise();
  deskMenu.raise();
  serveIcons(shell.webContents.session);
  loadOurs();
  win.on("resize", layout);
  win.on("resize", deskMenu.close);
  win.on("blur", deskMenu.close);
  win.on("show", watchDesks);
  // Switching back from System Settings can leave the tab visible the entire time.
  win.on("focus", () => {
    const t = activeTab();
    if (!panelOpen && t?.settings && !t.wc.isDestroyed()) t.wc.send("settings:active");
    push(); // and what macOS allows a site may have changed there
  });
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
  spaces.get(HOME).agentBlocked = !prefs.homeAgentAccess;
  if (saved?.barPos && Number.isFinite(saved.barPos.x) && Number.isFinite(saved.barPos.up)) {
    barPos = { x: saved.barPos.x, up: saved.barPos.up };
  }
  nativeTheme.themeSource = prefs.theme;
  loadProfiles();
  loadPlaces();
  loadExtensions();
  menus.menuBar();
  openWindow();
  bridge = new BrowserWindow({
    show: false,
    webPreferences: { preload: path.join(__dirname, "bridge-preload.cjs"), sandbox: true, contextIsolation: true },
  });
  // Agents can wait for their way in; the user's pages do not wait for it.
  bridge.loadFile(path.join(__dirname, "bridge.html"));
  sessionOf("Default");
  await extensionsReady.get("Default"); // so the pages opening now already have them
  await restore();
  watchIdle();
  watchPower(saverChanged);
});
