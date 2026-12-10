// Tab and window operations the daemon cannot do over CDP, plus the user's controls.
// The daemon drives `self.spaces` and receives user actions through the `agentHost` binding it installs.
const host = (msg) => {
  try {
    self.agentHost?.(JSON.stringify(msg));
  } catch {}
};
const PANEL = chrome.runtime.getURL("spaces.html");
const quiet = () => void chrome.runtime.lastError;
/** tabId -> { id, state, name } for every tab that belongs to a Desk. */
const looks = new Map();
/** The user's own tab the panel was last opened from, and which card was showing then. */
let home = null, current = "home";

self.spaces = {
  /** A Desk is a tab group in a window of its own, placed where the user's window is so switching looks like one window. */
  async create(title, focused = false) {
    const base = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    const box = base?.state === "normal"
      ? { left: base.left, top: base.top, width: base.width, height: base.height }
      : { width: 1280, height: 900 };
    // Chrome refuses a place that is mostly off screen, which the user's window may be.
    const w = await chrome.windows.create({ url: "about:blank", focused, ...box }).catch(() =>
      chrome.windows.create({ url: "about:blank", focused })
    );
    const tab = w.tabs[0];
    const groupId = await chrome.tabs.group({ tabIds: [tab.id], createProperties: { windowId: w.id } });
    await chrome.tabGroups.update(groupId, { title, color: focused ? "grey" : "blue" });
    return { groupId, tabId: tab.id };
  },
  /** Turn the user's own tab into a Desk, where it is. */
  async adopt(tabId) {
    const t = await chrome.tabs.get(tabId);
    const groupId = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: t.windowId } });
    await chrome.tabGroups.update(groupId, { title: (t.title || "").slice(0, 24), color: "blue" });
    return { groupId, title: t.title || "Tab" };
  },
  async createTab(groupId, url) {
    const [last] = (await chrome.tabs.query({ groupId })).slice(-1);
    const t = await chrome.tabs.create({ windowId: last.windowId, url, active: false });
    await chrome.tabs.group({ tabIds: [t.id], groupId });
    return t.id;
  },
  async join(tabIds, groupId) {
    for (const id of tabIds) await chrome.tabs.group({ tabIds: [id], groupId }).catch(() => {});
    return true;
  },
  async close(tabIds) {
    // Chrome keeps closed groups as saved groups, so take the tabs out first.
    for (const id of tabIds) await chrome.tabs.ungroup(id).catch(() => {});
    for (const id of tabIds) await chrome.tabs.remove(id).catch(() => {});
    return true;
  },
  /** The user asked to see the browser: bring their window forward, or open one. */
  async front() {
    const w = await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null);
    if (!w) return void (await chrome.windows.create({ focused: true }));
    if (w.state === "minimized") await chrome.windows.update(w.id, { state: "normal" });
    await chrome.windows.update(w.id, { focused: true });
    return true;
  },
  async reveal(tabId) {
    const t = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(t.windowId, { focused: true });
    return true;
  },
  async state() {
    const [tabs, targets, wins] = await Promise.all([
      chrome.tabs.query({}),
      chrome.debugger.getTargets(),
      chrome.windows.getAll(),
    ]);
    const byTab = new Map(targets.filter((t) => t.tabId != null && t.type === "page").map((t) => [t.tabId, t.id]));
    const normal = new Set(wins.filter((w) => w.type === "normal").map((w) => w.id));
    return tabs.map((t) => ({
      tabId: t.id,
      windowId: t.windowId,
      normal: normal.has(t.windowId),
      index: t.index,
      active: t.active,
      groupId: t.groupId,
      url: t.url || t.pendingUrl || "",
      title: t.title || "",
      targetId: byTab.get(t.id),
    }));
  },
  /** Show every Desk's state on its group and in its pages. */
  async paint(list) {
    const now = new Map();
    for (const s of list) {
      const name = s.name.length > 24 ? s.name.slice(0, 23) + "…" : s.name;
      await chrome.tabGroups.update(s.groupId, { title: name, color: GROUP[s.state] }).catch(() => {});
      for (const id of s.tabIds) now.set(id, { id: s.id, state: s.state, name: s.name });
    }
    for (const id of new Set([...looks.keys(), ...now.keys()])) {
      const look = now.get(id) || null;
      if (look) looks.set(id, look);
      else looks.delete(id);
      show(id, look);
    }
    return true;
  },
  /** Take the control bar out of a page while the agent photographs it. */
  async veil(tabId, on) {
    await chrome.tabs.sendMessage(tabId, { type: "veil", on }, { frameId: 0 }).catch(() => {});
    return true;
  },
  /** The daemon's list of Desks, for the panel. */
  async panel(data) {
    for (const s of data.spaces) s.fav = (await chrome.tabs.get(s.tabId).catch(() => null))?.favIconUrl || "";
    if (home && !(await chrome.tabs.get(home.tabId).catch(() => null))) home = null;
    chrome.runtime.sendMessage({ type: "panelData", ...data, home, current }).catch(() => {});
    return true;
  },
};

const GROUP = { agent: "blue", user: "yellow", wait: "yellow", done: "grey" };
const TITLE = {
  agent: "Desk — the agent is in control",
  user: "Desk — you are in control",
  wait: "Desk — the agent needs you",
  done: "Desk",
};
async function show(tabId, look) {
  chrome.action.setTitle({ tabId, title: look ? TITLE[look.state] : "Desk" }, quiet);
  try {
    await chrome.tabs.sendMessage(tabId, { type: "look", look }, { frameId: 0 });
  } catch {
    if (look) chrome.scripting.executeScript({ target: { tabId }, files: ["overlay.js"] }).catch(() => {});
  } // a page that was open before this extension loaded
}

/** Four small windows, like the Desk button. */
function icon(color) {
  const c = new OffscreenCanvas(32, 32), x = c.getContext("2d");
  x.strokeStyle = color;
  x.lineWidth = 2.6;
  for (const [a, b] of [[4, 6], [18, 6], [4, 18], [18, 18]]) {
    x.beginPath();
    x.roundRect(a, b, 10, 8, 2.4);
    x.stroke();
  }
  return x.getImageData(0, 0, 32, 32);
}
chrome.action.setIcon({ imageData: icon("#8a8d93") });
chrome.action.setBadgeText({ text: "" });

// ---- the Desk panel ----
const panelTabs = async () =>
  (await chrome.tabs.query({})).filter((t) => (t.url || t.pendingUrl || "").startsWith(PANEL));
async function togglePanel(tab) {
  if (!tab) return;
  if ((tab.url || tab.pendingUrl || "").startsWith(PANEL)) return void chrome.tabs.remove(tab.id).catch(() => {});
  const look = looks.get(tab.id);
  if (!look) {
    // A window that is covered draws nothing, and its picture would never arrive.
    const shot = await Promise.race([
      chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 55 }).catch(() => null),
      new Promise((r) => setTimeout(r, 1200, null)),
    ]);
    home = { tabId: tab.id, title: tab.title || "", url: tab.url || "", fav: tab.favIconUrl || "", shot };
  }
  current = look ? look.id : "home";
  const [old] = await panelTabs();
  if (!old) return void chrome.tabs.create({ windowId: tab.windowId, url: PANEL });
  await chrome.tabs.update(old.id, { active: true });
  await chrome.windows.update(old.windowId, { focused: true });
}
async function goHome() {
  const t = home && (await chrome.tabs.get(home.tabId).catch(() => null));
  if (!t) return void chrome.windows.create({});
  await chrome.tabs.update(t.id, { active: true });
  await chrome.windows.update(t.windowId, { focused: true });
}
chrome.action.onClicked.addListener(togglePanel);

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const tab = sender.tab;
  if (sender.url?.startsWith(PANEL)) {
    const done = () => tab && chrome.tabs.remove(tab.id).catch(() => {});
    if (m.type === "panel") host({ type: "panel" });
    if (m.type === "open") {
      host({ type: "reveal", spaceId: m.id });
      done();
    }
    if (m.type === "home") goHome().then(done);
    if (m.type === "new") {
      host({ type: "new" });
      done();
    }
    if (m.type === "close") host({ type: "close", spaceId: m.id });
    return;
  }
  if (!tab || sender.frameId !== 0) return;
  if (m.type === "hello") reply(looks.get(tab.id) || null);
  if (m.type === "toggle" || m.type === "stop") host({ type: m.type, tabId: tab.id, groupId: tab.groupId });
});

// ---- the toolbar button's menu and the shortcut ----
chrome.contextMenus.removeAll(() => {
  const menu = (id, title) => chrome.contextMenus.create({ id, title, contexts: ["action"] });
  menu("toggle", "Take over / hand back this Desk");
  menu("give", "Give this tab to the agent");
  menu("next", "Show the next agent Desk");
  menu("stop", "Stop this task");
  menu("close", "Stop and close this Desk");
});
chrome.contextMenus.onClicked.addListener((info, tab) =>
  host({ type: info.menuItemId, tabId: tab?.id, groupId: tab?.groupId })
);
chrome.commands.onCommand.addListener((c, tab) => {
  if (c === "toggle" && tab) host({ type: "toggle", tabId: tab.id, groupId: tab.groupId });
});

let timer;
const changed = () => {
  clearTimeout(timer);
  timer = setTimeout(() => host({ type: "changed" }), 80);
};
for (
  const e of [
    chrome.tabs.onCreated,
    chrome.tabs.onRemoved,
    chrome.tabs.onAttached,
    chrome.tabs.onReplaced,
    chrome.tabGroups.onRemoved,
  ]
) e.addListener(changed);
chrome.tabs.onUpdated.addListener((_, c) => {
  if (c.groupId !== undefined || c.status === "complete") changed();
});
