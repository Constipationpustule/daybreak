// The window's own chrome: tab strip, toolbar and what hangs from it. The address field (address.js) and the overview
// of Desks (board.js) look after themselves. The main process sends state; clicks go back.
const { X, el, host, cap, hue, txt, favicon, tabIcon, orderChildren, sameList, sameTab } = window.parts;
const $ = (s) => document.querySelector(s);
const send = (name, arg) => browser.send(name, arg);
// The language comes in the page's address (the main process reloads this page when it changes); words are looked up by key.
const LANG = I18N.pick(new URLSearchParams(location.search).get("lang") || "en");
const t = I18N.make(LANG);
document.documentElement.lang = LANG;
I18N.apply(t, document);
const size = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
/** The × that closes a tab, wherever the tab is listed. */
function closeButton(id) {
  const x = el("button", "x", X);
  x.title = t("closeTabTip");
  x.setAttribute("aria-label", t("closeTabAria"));
  x.addEventListener("click", (ev) => {
    ev.stopPropagation();
    send("closeTab", id);
  });
  return x;
}
let state;
// No motion when the user asked for none, or when the window is not being drawn (its timers barely run then).
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const calm = () =>
  document.documentElement.classList.contains("still") || reducedMotion.matches ||
  document.visibilityState !== "visible";
const EXPO = "cubic-bezier(.16, 1, .3, 1)";
/** Let an element play its way out, then drop it. */
function leave(e, frames, ms) {
  if (calm()) return e.remove();
  e.inert = true;
  e.classList.add("leaving");
  const remove = () => e.remove();
  e.animate(frames, { duration: ms, easing: "ease-in", fill: "forwards" })
    .finished.then(remove, remove);
}

// ---- tab strip -------------------------------------------------------------------
const tabEls = new Map();
const tabStrip = $("#tabs");
const grip = $("#railGrip");
const tabSearch = window.createTabSearch({
  readTabs: () => state.tabs,
  activeTab: () => state.active,
  inPlace: () => !!state.strip?.left && !state.strip.collapsed,
  orderChildren,
  selectTab: (id) => send("selectTab", id),
  closeButton,
  overlaySync,
  favicon: tabIcon,
  host,
});
$("#railToggle").addEventListener("click", () => send("collapseTabs"));
$("#strip").addEventListener("contextmenu", (ev) => {
  if (ev.defaultPrevented) return;
  ev.preventDefault();
  send("tabMenu");
});
const tabMotion = window.createTabMotion({ calm, reducedMotion, easing: EXPO });

function positionTabs(strip) {
  const { left = 0, top = 84, gutter = 0, toolbar, collapsed, min, max } = strip || {};
  const toggle = $("#railToggle");
  document.body.style.setProperty("--rail", left + "px");
  document.body.style.setProperty("--page-top", top + "px");
  document.body.style.setProperty("--gutter", gutter + "px");
  document.body.style.setProperty("--toolbar-height", (toolbar || top) + "px");
  tabStrip.setAttribute("aria-orientation", left ? "vertical" : "horizontal");
  if (!left) return;
  toggle.title = t(collapsed ? "expandTabs" : "collapseTabs");
  toggle.setAttribute("aria-label", toggle.title);
  toggle.setAttribute("aria-expanded", String(!collapsed));
  if (collapsed) return;
  grip.setAttribute("aria-valuemin", min);
  grip.setAttribute("aria-valuemax", max);
  grip.setAttribute("aria-valuenow", left);
}
const fitRail = (width) => Math.min(state.strip.max, Math.max(state.strip.min, Math.round(width)));
grip.addEventListener("keydown", (ev) => {
  if (!["ArrowLeft", "ArrowRight"].includes(ev.key)) return;
  ev.preventDefault();
  send(
    "resizeTabs",
    fitRail(state.strip.left + (ev.key === "ArrowLeft" ? -12 : 12)),
  );
});
// Drag a guide instead of resizing every live page on each pointer move.
grip.addEventListener("pointerdown", (ev) => {
  if (ev.button || !ev.isPrimary) return;
  const start = state.strip.left;
  let width = start;
  grip.setPointerCapture(ev.pointerId);
  grip.classList.add("sizing");
  overlaySync();
  grip.onpointermove = (e) => {
    width = fitRail(start + e.clientX - ev.clientX);
    grip.style.translate = width - start + "px";
  };
  grip.onpointerup = () => {
    if (width !== start) send("resizeTabs", width);
  };
  grip.onlostpointercapture = () => {
    grip.onpointermove = grip.onpointerup = grip.onlostpointercapture = null;
    grip.classList.remove("sizing");
    grip.style.translate = "";
    overlaySync();
  };
});
function revealActiveTab() {
  tabStrip.querySelector(".tab.on")?.scrollIntoView({
    block: "nearest",
    inline: "nearest",
  });
}
new ResizeObserver(revealActiveTab).observe(tabStrip);
tabStrip.addEventListener("wheel", (ev) => {
  if (state?.strip?.left) return;
  if (
    ev.ctrlKey || ev.shiftKey || ev.deltaX ||
    tabStrip.scrollWidth <= tabStrip.clientWidth
  ) return;
  ev.preventDefault();
  const unit = ev.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
  tabStrip.scrollLeft += ev.deltaY * unit;
}, { passive: false });
function makeTab(id) {
  const e = el(
    "div",
    "tab",
    `<span class="fav"></span><span class="title"></span><button class="snd" hidden><svg viewBox="0 0 20 20"><path d="M4 8v4h2.6l3.4 3V5L6.6 8z"/><path class="w" d="M13 7.5a3.6 3.6 0 0 1 0 5M15 5.5a6.4 6.4 0 0 1 0 9"/><path class="m" d="m13 8 4 4M17 8l-4 4"/></svg></button>`,
  );
  e.append(closeButton(id));
  e.querySelector(".snd").addEventListener("click", (ev) => {
    ev.stopPropagation();
    send("muteTab", id);
  });
  e.tabIndex = 0;
  e.setAttribute("role", "tab");
  e.addEventListener("mousedown", (ev) => {
    if (ev.target.closest(".x, .snd")) return;
    if (ev.button === 1) send("closeTab", id);
    else if (ev.button === 0) {
      send("selectTab", id);
      dragTab(e, ev, id);
    }
  });
  e.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    send("tabMenu", id);
  });
  e.addEventListener("keydown", (ev) => {
    if (
      ev.target === e && state.strip?.left &&
      ["ArrowUp", "ArrowDown"].includes(ev.key)
    ) {
      ev.preventDefault();
      const next = ev.key === "ArrowUp" ? e.previousElementSibling : e.nextElementSibling;
      if (next && !next.inert) next.focus();
      return;
    }
    if (ev.target !== e || (ev.key !== "Enter" && ev.key !== " ")) return;
    ev.preventDefault();
    send("selectTab", id);
  });
  return e;
}

function syncTabOrder() {
  const ids = new Set(state.tabs.map((t) => t.id));
  for (const [id, element] of tabEls) {
    if (!ids.has(id)) {
      element.remove();
      tabEls.delete(id);
    }
  }
  const ordered = state.tabs.map(({ id }) => {
    if (!tabEls.has(id)) tabEls.set(id, makeTab(id));
    return tabEls.get(id);
  });
  orderChildren(tabStrip, ordered);
}

function updateTab(tb, prior) {
  const e = tabEls.get(tb.id);
  e.classList.toggle("loading", tb.loading);
  if (!prior || prior.title !== tb.title) {
    e.title = tb.title;
    e.setAttribute("aria-label", tb.title);
    txt(e.querySelector(".title"), tb.title);
  }
  if (!prior || prior.url !== tb.url || prior.fav !== tb.fav) {
    tabIcon(e.querySelector(".fav"), tb.url, tb.fav);
  }
  if (!prior || prior.sound !== tb.sound) {
    const snd = e.querySelector(".snd");
    snd.hidden = !tb.sound;
    snd.classList.toggle("off", tb.sound === "muted");
    snd.title = tb.sound === "muted" ? t("unmuteTab") : t("muteTab");
  }
}
function selectRow(id, on) {
  const row = tabEls.get(id);
  if (!row) return;
  row.classList.toggle("on", on);
  row.setAttribute("aria-selected", on);
}

function renderTabs(previous, resized) {
  const sameSpace = previous?.space.key === state.space.key;
  const changed = !sameSpace || !sameList(previous.tabs, state.tabs, sameTab);
  const selected = !sameSpace || previous.active !== state.active;
  if (tabSearch.open()) {
    if (selected || resized || state.panel || state.ask) tabSearch.close();
    else if (changed) tabSearch.refresh();
  }
  if (!changed && !selected && !resized && previous.still === state.still && !state.panel) return;
  const reorder = !sameSpace || (changed && !sameList(previous.tabs, state.tabs, (a, b) => a.id === b.id));
  const play = tabMotion.prepare(previous, state, resized, reorder);
  if (reorder) syncTabOrder();
  if (changed) {
    // A reorder need not reload the other favicons.
    const old = reorder ? new Map((sameSpace ? previous.tabs : []).map((tab) => [tab.id, tab])) : null;
    state.tabs.forEach((tb, i) => {
      const prior = old ? old.get(tb.id) : previous.tabs[i];
      if (!prior || !sameTab(prior, tb)) updateTab(tb, prior);
      if (!prior && tb.id !== state.active) selectRow(tb.id, false);
    });
  }
  if (selected) {
    selectRow(previous?.active, false);
    selectRow(state.active, true);
  }
  if (selected || resized) revealActiveTab();
  play?.();
}

/** Drag a tab along the strip: the others step aside as it passes, and it stays where it is dropped. */
function dragTab(e, ev, id) {
  const box = tabStrip;
  const all = [...box.children];
  const from = all.indexOf(e);
  if (from < 0 || all.length < 2) return;
  const vertical = !!state.strip?.left;
  const coord = vertical ? "clientY" : "clientX";
  const offset = vertical ? "offsetTop" : "offsetLeft";
  const scroll = vertical ? "scrollTop" : "scrollLeft";
  const origin = ev[coord] + box[scroll];
  const step = all[1][offset] - all[0][offset];
  if (step <= 0) return;
  const translate = (d) => vertical ? `translateY(${d}px)` : `translateX(${d}px)`;
  let to = from, live = false;
  const move = (m) => {
    const delta = m[coord] + box[scroll] - origin;
    if (!live && Math.abs(delta) < 6) return;
    if (!live) {
      live = true;
      tabMotion.stop();
      box.classList.add("sorting");
      e.classList.add("dragging");
    }
    const distance = Math.max(-from * step, Math.min((all.length - 1 - from) * step, delta));
    e.style.transform = translate(distance);
    const next = from + Math.round(distance / step);
    // Only the neighbours crossed by this move need to step aside.
    while (to !== next) {
      const direction = Math.sign(next - to);
      const back = (to - from) * direction < 0;
      const sibling = all[back ? to : to + direction];
      sibling.style.transform = back ? "" : translate(-direction * step);
      to += direction;
    }
  };
  const up = () => {
    removeEventListener("mousemove", move);
    removeEventListener("mouseup", up);
    if (!live) return;
    box.classList.remove("sorting");
    e.classList.remove("dragging");
    for (let i = Math.min(to, from); i <= Math.max(to, from); i++) all[i].style.transform = "";
    if (to !== from && all.every((tab) => tab.parentElement === box && !tab.inert)) {
      box.moveBefore(e, to > from ? all[to].nextSibling : all[to]);
      send("moveTab", { id, index: to });
    }
  };
  addEventListener("mousemove", move);
  addEventListener("mouseup", up);
}

// ---- what hangs below the toolbar, over the page: the main process puts this page on top while any of it shows -------
const HANGING = ["#omni", "#dlMenu", "#ask", "#extPanel", "#tabPicker", "#accessPanel", "#saverPanel"].map($);
let overlayOn = false, lowering, glassAt;
const LEAVE = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--leave")) * 1000;
function overlaySync() {
  const list = HANGING.find((e) => e.popover ? e.matches(":popover-open") : !e.hidden);
  const on = !!list || grip.classList.contains("sizing");
  const glass = list && glassOf(list), at = JSON.stringify(glass);
  if (on === overlayOn && at === glassAt) return;
  glassAt = at;
  clearTimeout(lowering);
  // What hung there takes a moment to leave, and the page comes back on top only once it has.
  if (on !== overlayOn && !on) lowering = setTimeout(setOverlay, LEAVE, false);
  overlayOn = on;
  setOverlay(true, glass);
}
function setOverlay(on, glass) {
  document.body.classList.toggle("over", on);
  send("overlay", { on, glass });
}
/** Where a list settles in the window, whatever it is doing on its way there; nothing for one with a ground of its own. */
function glassOf(list) {
  const { backdropFilter, borderRadius } = getComputedStyle(list);
  if (backdropFilter === "none") return;
  let x = 0, y = 0;
  for (let e = list; e; e = e.offsetParent) {
    x += e.offsetLeft;
    y += e.offsetTop;
  }
  return { x, y, width: list.offsetWidth, height: list.offsetHeight, radius: parseFloat(borderRadius) };
}
const listsResized = new ResizeObserver(overlaySync);
for (const list of HANGING) listsResized.observe(list);

const address = window.createAddress({ $, send, t, overlaySync });
const board = window.createBoard({ $, send, t, calm, leave, easing: EXPO });

// ---- a site asks to use the camera, the microphone, your location, or to send notifications ---------------
/** Something the browser has to tell the user (macOS refusing the camera, say), shown where a site's question would be. */
let notice = null, noticeTimer;
function renderAsk(a) {
  const box = $("#ask");
  const sig = a ? `${a.id} ${a.what}` : notice ? "notice " + notice.text : "";
  if ((box.dataset.sig || "") === sig) return;
  box.dataset.sig = sig;
  box.hidden = !a && !notice;
  if (!a && notice) {
    const { text, action } = notice;
    const ok = el("button", action ? "pill ghost" : "pill primary");
    ok.textContent = t("doneBtn");
    ok.addEventListener("click", clearNotice);
    const row = el("div", "row");
    row.append(ok);
    if (action) {
      const act = el("button", "pill primary");
      act.textContent = action.label;
      act.addEventListener("click", () => {
        clearNotice();
        send(...action.send);
      });
      row.append(act);
    }
    box.replaceChildren(Object.assign(el("p"), { textContent: text }), row);
  } else if (a) {
    const say = el("p", "", `<b></b> <span></span>`);
    say.querySelector("b").textContent = host(a.origin) || a.origin;
    say.querySelector("span").textContent = t("askLine", a.what);
    const row = el("div", "row");
    const no = el("button", "pill ghost");
    no.textContent = t("block");
    const yes = el("button", "pill primary");
    yes.textContent = t("allow");
    no.addEventListener("click", () => send("answer", { id: a.id, yes: false }));
    yes.addEventListener("click", () => send("answer", { id: a.id, yes: true }));
    row.append(no, yes);
    const note = t(state.space.profile.private ? "privatePermission" : "remembered");
    box.replaceChildren(say, Object.assign(el("small"), { textContent: note }), row);
  }
  overlaySync();
}

// ---- what this page has asked to use, and whether it may: a button in the address bar, and a list under it --------
const accessPanel = $("#accessPanel");
const PERMISSION = {
  camera: '<rect x="2.75" y="5.25" width="10.25" height="9.5" rx="2.6"/><path d="m13 9.1 4.25-2.6v7L13 10.9"/>',
  microphone:
    '<rect x="7.25" y="2.75" width="5.5" height="9.25" rx="2.75"/><path d="M4.5 9.75a5.5 5.5 0 0 0 11 0M10 15.25v2"/>',
  geolocation: '<path d="M10 17.25s5.25-4.6 5.25-8.75a5.25 5.25 0 0 0-10.5 0c0 4.15 5.25 8.75 5.25 8.75z"/>' +
    '<circle cx="10" cy="8.5" r="1.9"/>',
  notifications: '<path d="M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.25 1.25H4.25zM8.5 16.75h3"/>',
};
const refused = ({ value, system }) => value === "block" || ["denied", "restricted"].includes(system);
const permissionIcon = (item) =>
  `<svg viewBox="0 0 20 20">${PERMISSION[item.name]}${
    refused(item) ? '<path class="no" d="m3.5 3.5 13 13"/>' : ""
  }</svg>`;
let accessSig = "", accessChanged = false;
function renderAccess(items) {
  const sig = JSON.stringify(items);
  if (sig === accessSig) return;
  accessSig = sig;
  const button = $("#access");
  button.hidden = !items.length;
  if (!items.length) {
    accessChanged = false;
    return accessPanel.hidePopover();
  }
  const shown = items.find(refused) || items[0];
  button.innerHTML = permissionIcon(shown);
  button.classList.toggle("off", refused(shown));
  button.title = t("siteAccess");
  button.setAttribute("aria-label", button.title);
  if (accessPanel.matches(":popover-open")) paintAccess(items);
}
function paintAccess(items) {
  const rows = items.map((item) => {
    const row = el("div", "use", `${permissionIcon(item)}<span></span><div class="seg"></div>`);
    row.querySelector("span").textContent = t("sPermName", item.name);
    row.querySelector(".seg").append(...["allow", "block"].map((value) => {
      const b = el("button", item.value === value ? "on" : "");
      b.textContent = t(value);
      b.setAttribute("aria-pressed", item.value === value);
      b.addEventListener("click", () => {
        if (item.value === value) return;
        accessChanged = true;
        send("setAccess", { key: item.key, value });
      });
      return b;
    }));
    return row;
  });
  const foot = (text, label, press) => {
    const e = el("div", "foot", `<p></p><button class="pill primary"></button>`);
    e.querySelector("p").textContent = text;
    e.querySelector("button").textContent = label;
    e.querySelector("button").addEventListener("click", () => {
      accessPanel.hidePopover();
      press();
    });
    return e;
  };
  // macOS has the last word, whatever is chosen here.
  const off = items.find((item) => item.value !== "block" && refused(item));
  const more = off
    ? [foot(t("systemMediaOff", off.name), t("openSystemSettings"), () => send("openMediaAccess", off.name))]
    : accessChanged
    ? [foot(t("reloadToApply"), t("reload"), () => send("reload"))]
    : [];
  const head = Object.assign(el("h2"), { textContent: t("siteAccessOf", host(items[0].origin)) });
  accessPanel.replaceChildren(head, ...rows, ...more);
}
accessPanel.addEventListener("beforetoggle", (e) => {
  if (e.newState !== "open") return;
  const { right } = $("#address").getBoundingClientRect();
  accessPanel.style.right = `${innerWidth - right}px`;
  paintAccess(state.access);
});
accessPanel.addEventListener("toggle", overlaySync);

// ---- energy: a leaf while it is saved, and how to stop that --------------------------------------------
const saverPanel = $("#saverPanel");
function renderSaver(saver) {
  $("#saver").hidden = !saver;
  if (saver) txt($("#saverSays"), t("saverSays", Math.round(saver.level * 100)));
  else saverPanel.hidePopover();
}
saverPanel.addEventListener("beforetoggle", (e) => {
  if (e.newState !== "open") return;
  saverPanel.style.right = `${innerWidth - $("#saver").getBoundingClientRect().right}px`;
});
saverPanel.addEventListener("toggle", overlaySync);
$("#saverMore").addEventListener("click", () => {
  saverPanel.hidePopover();
  send("settings", "general");
});
$("#saverRefuse").addEventListener("click", () => send("refuseSaver"));
navigator.getBattery?.().then((battery) => {
  const tell = () => send("battery", battery.level);
  battery.addEventListener("levelchange", tell);
  tell();
});

// ---- find in page: a field in the toolbar, so the page stays yours to click ------------------------
function findOpen() {
  if (state?.panel) return board.focusSearch();
  tabSearch.close();
  const q = $("#findQ");
  $("#find").hidden = false;
  q.focus();
  q.select();
  if (q.value) send("find", { text: q.value });
}
function findClose(quiet) {
  if ($("#find").hidden) return;
  $("#find").hidden = true;
  $("#find").classList.remove("none");
  txt($("#findN"), "");
  if (!quiet) send("findStop");
}
const findAgain = (forward) => {
  if (!$("#find").hidden && $("#findQ").value) send("find", { text: $("#findQ").value, forward, again: true });
};
browser.on("found", (r) => {
  if ($("#find").hidden) return;
  const has = !!$("#findQ").value;
  txt($("#findN"), has ? `${r.at}/${r.of}` : "");
  $("#find").classList.toggle("none", has && !r.of);
});
browser.on("find", (what) => (what === "open" ? findOpen() : findAgain(what !== "prev")));

// ---- downloads: a button that appears with the first one, and a short list under it ------------------
function renderDownloads() {
  const list = state.downloads || [];
  $("#dlBox").hidden = !list.length;
  if (!list.length) return dlMenu(false);
  const going = list.filter((d) => d.state === "going");
  const part = going.length ? going.reduce((a, d) => a + (d.total ? d.got / d.total : 0), 0) / going.length : 0;
  $("#dl").classList.toggle("going", going.length > 0);
  $("#dl").style.setProperty("--p", part.toFixed(3));
  $("#dl").title = going.length ? t("downloading", going.length) : t("downloads");
  if (!$("#dlMenu").hidden) paintDownloads();
}
function paintDownloads() {
  const m = $("#dlMenu");
  const sig = JSON.stringify(
    state.downloads.map((d) => [d.id, d.state, d.total ? Math.round((d.got / d.total) * 60) : d.got >> 18]),
  );
  if (m.dataset.sig === sig) return;
  m.dataset.sig = sig;
  const clear = el("button", "manage");
  clear.textContent = t("clearList");
  clear.addEventListener("click", () => {
    dlMenu(false);
    send("clearDownloads");
  });
  m.replaceChildren(
    Object.assign(el("div", "head"), { textContent: t("downloads") }),
    ...state.downloads.map((d) => {
      const b = el("button", "dlrow " + d.state, `<span class="dn"></span><span class="ds"></span><i class="dp"></i>`);
      b.setAttribute("role", "menuitem");
      b.title = d.name;
      b.querySelector(".dn").textContent = d.name;
      b.querySelector(".ds").textContent = d.state === "going"
        ? `${d.total ? t("of", size(d.got), size(d.total)) : size(d.got)} · ${t("clickToCancel")}`
        : d.state === "done"
        ? `${size(d.got)} · ${t("showInFinder")}`
        : d.state === "cancelled"
        ? t("cancelled")
        : t("failed");
      b.querySelector(".dp").style.transform = `scaleX(${d.total ? d.got / d.total : 0})`;
      b.addEventListener("click", () => {
        if (d.state === "going") send("cancelDownload", d.id);
        else {
          dlMenu(false);
          send("showDownload", d.id);
        }
      });
      return b;
    }),
    el("hr"),
    clear,
  );
}
function dlMenu(open) {
  const m = $("#dlMenu");
  if (m.hidden === !open) return;
  m.hidden = !open;
  m.dataset.sig = "";
  $("#dl").setAttribute("aria-expanded", open);
  if (open) paintDownloads();
  overlaySync();
}

$("#allBookmarks").addEventListener("click", () => send("allBookmarks"));
function renderBookmarks(previous = [], items = []) {
  if (sameList(previous, items, (a, b) => a.title === b.title && a.url === b.url && a.fav === b.fav)) return;
  $("#bookmarkBar").hidden = !items.length;
  $("#bookmarkItems").replaceChildren(...items.map((item) => {
    const button = el("button", "", '<span class="fav"></span><span></span>');
    button.title = item.url;
    button.lastElementChild.textContent = item.title || host(item.url);
    favicon(button.firstElementChild, item.url, item.fav);
    button.onclick = () => send("navigate", item.url);
    button.oncontextmenu = (event) => {
      event.preventDefault();
      send("bookmarkMenu", item.url);
    };
    return button;
  }));
}

function render(s) {
  const previous = state;
  state = s;
  const look = s.space.look && s.space.look.state !== "done" ? s.space.look.state : "";
  const tab = s.tabs.find((tb) => tb.id === s.active);
  if (s.panel) {
    address.close();
    dlMenu(false);
  }
  if (s.radius) document.documentElement.style.setProperty("--page-r", s.radius + "px");
  document.documentElement.classList.toggle("still", !!s.still);
  const cls = [
    s.mac ? "mac" : "",
    s.strip?.left ? "vertical" : "",
    s.strip?.collapsed ? "collapsed" : "",
    look,
    s.panel ? "board" : "",
    s.space.profile.private ? "private" : "",
    !s.panel && !tab?.url ? "own-page" : "",
    document.body.classList.contains("loading") ? "loading" : "",
    overlayOn ? "over" : "",
  ].filter(Boolean).join(" ");
  if (document.body.className !== cls) document.body.className = cls;
  const resized = previous?.strip?.left !== s.strip?.left ||
    previous?.strip?.top !== s.strip?.top ||
    previous?.strip?.max !== s.strip?.max;
  if (resized) positionTabs(s.strip);
  renderBookmarks(previous?.bookmarks, s.bookmarks);
  renderTabs(previous, resized);
  board.update(previous, s);
  $("#back").disabled = !s.nav.back;
  $("#forward").disabled = !s.nav.forward;
  const chip = $("#chip");
  chip.hidden = !s.space.key;
  const chipName = s.space.profile.private ? t("privateDesk") : s.space.name;
  txt(chip, chipName);
  txt($("#deskLabel"), chipName);
  $("#ext").hidden = !s.extensions;
  renderSaver(s.saver);
  // Only who has several profiles needs to be told which one this is: the button then wears its colour.
  const { profile } = s.space, told = s.profiles.length > 1 && !profile.private;
  $("#menu").style.color = told ? `color-mix(in srgb, ${profile.color} 82%, var(--fg))` : "";
  $("#menu").title = (told ? t("profileTip", profile.name) + " — " : "") + t("menuTip");
  const w = $("#nWait"), d = $("#nDone");
  w.hidden = !s.counts.wait;
  txt(w, cap(s.counts.wait));
  d.hidden = !s.counts.done || !!s.counts.wait;
  txt(d, cap(s.counts.done));
  $("#spaceBtn").classList.toggle("busy", s.counts.agent > 0 && w.hidden && d.hidden);
  const switchedTab = previous?.active !== s.active;
  if (switchedTab || s.panel) findClose(true);
  const star = $("#star");
  star.hidden = !s.canStar;
  star.classList.toggle("on", !!s.starred);
  star.title = s.starred ? t("bookmarkRemove") : t("bookmarkAdd");
  star.setAttribute("aria-pressed", !!s.starred);
  const add = $("#storeAdd");
  add.hidden = !s.store;
  add.disabled = s.store?.state !== "new";
  if (s.store) txt(add, t({ new: "storeAddBtn", adding: "storeAdding", added: "storeAdded" }[s.store.state]));
  renderAsk(s.panel ? null : s.ask);
  renderAccess(s.panel ? [] : s.access);
  renderDownloads();
  // A Desk out of sight has begun to wait for the user: say so where Desks are found.
  if (previous && !s.panel && s.counts.away > previous.counts.away) send("deskCall", deskAnchor());
  address.update(tab, switchedTab, s.engine);
}

$("#newTab").addEventListener("click", () => send("newTab"));
// Resting on the Desk button opens the Desk menu under it (a view of its own, placed by the main process).
const deskAnchor = () => {
  const { x, y, width, height } = $("#spaceBtn").getBoundingClientRect();
  return { x, y, width, height };
};
for (const button of [$("#spaceBtn"), $("#chip")]) {
  button.addEventListener("click", () => send("togglePanel"));
  button.addEventListener("pointerenter", () => send("deskHover", deskAnchor()));
  button.addEventListener("pointerleave", () => send("deskHover", null));
  button.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown") return;
    e.preventDefault();
    send("deskFocus", deskAnchor());
  });
}
$("#boardBtn").addEventListener("click", () => send("togglePanel"));
$("#back").addEventListener("click", () => send("back"));
$("#forward").addEventListener("click", () => send("forward"));
$("#reload").addEventListener("click", () => send("reload"));
$("#menu").addEventListener("click", () => send("profileMenu"));
// ---- extensions: behind the one button, each extension's own, with its badge -------------------------------------
const extPanel = $("#extPanel");
const watched = new Set();
/** Where the button stands: the panel hangs from it, and so does an extension's pop-up. */
const extAnchor = () => {
  const { left: x, top: y, width, height } = $("#ext").getBoundingClientRect();
  return { x, y, width, height };
};
async function renderExtensions() {
  if (!state.extensions || !extPanel.matches(":popover-open")) return;
  const { partition, names, tab: tabId } = state.extensions;
  const { actions } = await extensionActions.list(partition);
  $("#extList").replaceChildren(...actions.map((action) => {
    // What an extension has set for this tab alone comes before what it set for all of them.
    const { title, text, color, iconModified = "" } = { ...action, ...action.tabs[tabId] };
    const row = el(
      "button",
      "sug",
      `<span class="fav"><img alt=""></span><span class="st"></span><b class="badge"></b>`,
    );
    const name = names[action.id] || title, picture = row.querySelector("img");
    // An extension that brought no picture is known by its initial, as a site is.
    picture.addEventListener("error", () => {
      const initial = Object.assign(el("i", "dot"), { textContent: name[0].toUpperCase() });
      initial.style.setProperty("--h", hue(name));
      picture.replaceWith(initial);
    });
    picture.src = `crx://extension-icon/${action.id}/32/2?` +
      new URLSearchParams({ tabId, partition, t: iconModified });
    txt(row.querySelector(".st"), name);
    row.title = title;
    txt(row.querySelector(".badge"), text);
    row.querySelector(".badge").style.background = color || "";
    row.addEventListener("click", () => {
      extPanel.hidePopover();
      extensionActions.press(partition, { eventType: "click", extensionId: action.id, tabId, anchorRect: extAnchor() });
    });
    return row;
  }));
}
extPanel.addEventListener("beforetoggle", (e) => {
  if (e.newState !== "open") return;
  const { x, width } = extAnchor();
  extPanel.style.right = `${innerWidth - x - width}px`;
});
extPanel.addEventListener("toggle", () => {
  overlaySync();
  if (!extPanel.matches(":popover-open")) return;
  const { partition } = state.extensions;
  if (!watched.has(partition)) {
    watched.add(partition);
    extensionActions.watch(partition);
  }
  renderExtensions();
});
extensionActions.onChange(renderExtensions);
$("#extManage").addEventListener("click", () => {
  extPanel.hidePopover();
  send("settings", "extensions");
});
$("#findQ").addEventListener("input", () => {
  $("#find").classList.remove("none");
  send("find", { text: $("#findQ").value });
});
$("#findQ").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    findAgain(!e.shiftKey);
  } else if (e.key === "Escape") {
    e.stopPropagation();
    findClose();
  }
});
$("#findNext").addEventListener("click", () => findAgain(true));
$("#findPrev").addEventListener("click", () => findAgain(false));
$("#findX").addEventListener("click", () => findClose());
$("#dl").addEventListener("click", (e) => {
  e.stopPropagation();
  dlMenu($("#dlMenu").hidden);
});
$("#storeAdd").addEventListener("mousedown", (e) => e.preventDefault());
$("#storeAdd").addEventListener("click", (e) => {
  e.stopPropagation();
  send("addFromStore");
});
const copyUrl = $("#copyUrl");
copyUrl.addEventListener("mousedown", (e) => e.preventDefault());
copyUrl.addEventListener("click", () => {
  send("copyAddress");
  copyUrl.classList.add("copied");
  setTimeout(() => copyUrl.classList.remove("copied"), 1400);
});
$("#star").addEventListener("mousedown", (e) => e.preventDefault());
$("#star").addEventListener("click", (e) => {
  e.stopPropagation();
  send("bookmark");
});
// Clicking away from a site's request leaves it unanswered (a no, for this once).
document.addEventListener("mousedown", (e) => {
  const box = $("#ask");
  if (box.hidden || e.target.closest("#ask")) return;
  if (state.ask) send("answer", { id: state.ask.id, yes: null });
  else clearNotice();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#dlMenu").hidden) dlMenu(false);
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".menu")) {
    dlMenu(false);
  }
});
browser.on("state", render);
browser.on("focusAddress", () => {
  tabSearch.close();
  findClose(true);
  $("#url").focus();
  $("#url").select();
});
browser.on("searchTabs", () => tabSearch.toggle());
const clearNotice = () => {
  clearTimeout(noticeTimer);
  notice = null;
  renderAsk(state?.panel ? null : state?.ask);
};
browser.on("notice", (said) => {
  if (board.tell(said.text)) return;
  notice = said;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(clearNotice, 10000);
  renderAsk(state?.panel ? null : state?.ask);
});
send("ready");
