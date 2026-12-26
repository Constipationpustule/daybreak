// The window's own chrome: tab strip, toolbar, the board of Desks and the profile sheet. The main process sends
// state; clicks go back.
const { X, PIN, BURST, el, img, host, cap, hue, txt, face, favicon, tabIcon, orderChildren } = window.parts;
const $ = (s) => document.querySelector(s);
const send = (name, arg) => browser.send(name, arg);
// The language comes in the page's address (the main process reloads this page when it changes); words are looked up by key.
const LANG = I18N.pick(new URLSearchParams(location.search).get("lang") || "en");
const t = I18N.make(LANG);
document.documentElement.lang = LANG;
I18N.apply(t, document);
const BADGE = { agent: t("agentInControl"), wait: t("needsYou"), user: t("youInControl"), done: t("done") };
const FIND = `<svg viewBox="0 0 20 20"><circle cx="9" cy="9" r="4.75"/><path d="m12.5 12.5 3.25 3.25"/></svg>`;
const GLOBE =
  `<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.5"/><path d="M3.5 10h13M10 3.5c2 2 2 11 0 13M10 3.5c-2 2-2 11 0 13"/></svg>`;
const bare = (u) => String(u || "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
const isAddr = (t) => {
  t = t.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ||
    (!/\s/.test(t) && /^([^/]+\.[a-z0-9-]{2,}|localhost|\d+\.\d+\.\d+\.\d+)(:\d+)?(\/|$)/i.test(t));
};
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
let state, shownUrl;
let filter = "all", who = "all", query = "", searchOpen = false;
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

// ---- the address field suggests: what you typed, tabs already open, pages you have been to ---------
const omni = { open: false, items: [], sel: -1, typed: "" };
let deleting = false;
function omniClose() {
  omni.open = false;
  omni.items = [];
  omni.sel = -1;
  if (!$("#omni").hidden) {
    $("#omni").hidden = true;
    overlaySync();
  }
}
function omniPaint() {
  const box = $("#omni");
  box.classList.toggle("fresh", box.hidden && omni.open);
  box.hidden = !omni.open;
  overlaySync();
  if (!omni.open) return; // rows arrive one after another only as the list opens
  box.replaceChildren(...omni.items.map((it, i) => {
    const row = el(
      "div",
      "sug" + (i === omni.sel ? " on" : ""),
      `<span class="fav"></span><span class="st"></span><span class="su"></span><span class="tag"></span>`,
    );
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", i === omni.sel);
    const set = (c, v) => (row.querySelector(c).textContent = v);
    if (it.kind === "ask") {
      const addr = isAddr(omni.typed);
      row.querySelector(".fav").innerHTML = addr ? GLOBE : FIND;
      set(".st", omni.typed.trim());
      set(".tag", addr ? t("open") : t("searchWith", state.engine || ""));
    } else {
      favicon(row.querySelector(".fav"), it.url, it.fav);
      set(".st", it.title || bare(it.url));
      set(".su", bare(it.url));
      set(
        ".tag",
        it.kind === "tab" ? (it.where ? t("switchTabIn", it.where) : t("switchTab")) : it.mark ? t("bookmark") : "",
      );
    }
    row.addEventListener("mousedown", (e) => {
      e.preventDefault();
      omniGo(it);
    });
    row.addEventListener("pointermove", () => omniPoint(i));
    row.style.setProperty("--i", i);
    return row;
  }));
}
/** The pointer moves the highlight the arrow keys do; unlike them it leaves the field's own text alone. */
function omniPoint(sel) {
  if (sel === omni.sel) return;
  omni.sel = sel;
  [...$("#omni").children].forEach((row, i) => {
    row.classList.toggle("on", i === sel);
    row.setAttribute("aria-selected", i === sel);
  });
}
/** Go where a suggestion leads; with none chosen, to whatever is in the field. */
function omniGo(it) {
  const u = $("#url");
  const text = it?.kind === "ask" ? omni.typed : u.value;
  omniClose();
  if (it?.kind === "tab") {
    u.value = shownUrl || "";
    send("openTab", { key: it.key, id: it.id });
  } else send("navigate", it && it.kind !== "ask" ? it.url : text);
  u.blur();
}
browser.on("suggest", (r) => {
  const u = $("#url");
  if (document.activeElement !== u || r.q !== omni.typed) return;
  // Finish the address as it is typed (never while deleting): the rest arrives selected, so typing on replaces it.
  if (
    r.complete && !deleting && u.selectionStart === u.value.length && u.value === omni.typed &&
    r.complete.toLowerCase().startsWith(omni.typed.toLowerCase()) && r.complete.length > omni.typed.length
  ) {
    u.value = omni.typed + r.complete.slice(omni.typed.length);
    u.setSelectionRange(omni.typed.length, u.value.length);
  }
  omni.items = [{ kind: "ask" }, ...r.items];
  omni.sel = -1;
  omni.open = true;
  omniPaint();
});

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
  if (state?.panel) return focusSearch();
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

// ---- the address field: the site, plainly, until you click it --------------------------
function renderAddress(url, loading) {
  const a = $("#address");
  let u;
  try {
    u = new URL(url);
  } catch {}
  const web = !!u && /^https?:$/.test(u.protocol);
  a.classList.toggle("secure", web && u.protocol === "https:");
  a.classList.toggle("pretty", web);
  if (web) {
    txt($("#pretty b"), u.host.replace(/^www\./, ""));
    txt($("#pretty span"), (u.pathname === "/" ? "" : u.pathname) + u.search);
  }
  document.body.classList.toggle("loading", !!loading);
}

// ---- the board: Desks laid out like pins, each in the shortest column ---------------------
const cards = new Map();
const GX = 24, GY = 28, MIN = 260;
function place(animate = true) {
  const grid = $("#grid");
  const W = grid.clientWidth;
  if (!W || $("#panel").hidden) return;
  const n = Math.max(1, Math.min(6, Math.floor((W + GX) / (MIN + GX))));
  const cw = Math.floor((W - GX * (n - 1)) / n);
  const items = [...grid.children].filter((e) => !e.hidden && !e.classList.contains("leaving"));
  const w = cw + "px";
  for (const e of items) if (e.style.width !== w) e.style.width = w;
  const hs = items.map((e) => e.offsetHeight);
  let top = 0;
  const jump = [];
  let fresh = 0;
  const moving = animate && !calm();
  items.forEach((e, i) => {
    const col = i % n;
    if (col === 0 && i) top += Math.max(...hs.slice(i - n, i)) + GY;
    const to = `translate(${col * (cw + GX)}px, ${top}px)`;
    const isNew = !e.dataset.at;
    if (e.dataset.at !== to) {
      if (isNew || !moving) {
        e.classList.add("set");
        jump.push(e);
      }
      e.style.transform = to;
      e.dataset.at = to;
    }
    if (isNew && moving && fresh < 12) {
      e.animate([{ opacity: 0, translate: "0 8px", scale: .985 }, {
        opacity: 1,
        translate: "0 0",
        scale: 1,
      }], { duration: 280, delay: Math.min(fresh++, 6) * 18, easing: EXPO, fill: "backwards" });
    }
  });
  // Cards that appear or follow a resize go straight to their place; the rest glide.
  if (jump.length) {
    void grid.offsetHeight;
    for (const e of jump) e.classList.remove("set");
  }
  const last = hs.slice(Math.floor((hs.length - 1) / n) * n);
  const H = Math.max(0, top + Math.max(...last)) + "px";
  if (grid.style.height !== H) grid.style.height = H;
}
new ResizeObserver(() => place(false)).observe($("#grid"));
// A soft light follows the pointer across the card under it.
let spot = 0;
$("#grid").addEventListener("mousemove", (ev) => {
  const t = ev.target.closest?.(".card:not(.add) .thumb");
  if (!t || spot || calm()) return;
  spot = requestAnimationFrame(() => {
    spot = 0;
    const r = t.getBoundingClientRect();
    t.style.setProperty("--mx", ev.clientX - r.left + "px");
    t.style.setProperty("--my", ev.clientY - r.top + "px");
  });
});

function makeCard(key) {
  if (key === "add") {
    const e = el(
      "div",
      "card add",
      `<div class="thumb"><i class="plus"><svg viewBox="0 0 24 24"><path d="M12 4v16M4 12h16"/></svg></i><span class="in"></span></div>`,
    );
    e.tabIndex = 0;
    e.setAttribute("role", "button");
    e.setAttribute("aria-label", t("newSpace"));
    e.addEventListener("click", () => newSpace());
    e.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        newSpace();
      }
    });
    e.addEventListener("dragover", (ev) => {
      if (drag) {
        ev.preventDefault();
        move(null);
      }
    });
    e.addEventListener("drop", (ev) => {
      ev.preventDefault();
      dropped();
    });
    return e;
  }
  // Each card is the Desk's window in small: its tabs and address above, the page below.
  const e = el(
    "article",
    "card",
    `<div class="thumb">
      <div class="agent-light"></div>
      <div class="mini"><div class="mtabs"></div><div class="maddr"><span class="mh"></span></div></div>
      <div class="view">
        <img class="shot" alt="" hidden><div class="blank"><span class="big fav"></span><span class="host"></span></div>
        <div class="cbar" hidden><span class="ci">${BURST}</span><span class="ct"></span><button class="cb" hidden></button></div>
        ${
      key
        ? `<div class="tools"><button class="act pin" aria-label="${
          t("keepSpace")
        }">${PIN}</button><button class="act close" title="${t("stopClose")}" aria-label="${
          t("stopClose")
        }">${X}</button></div>`
        : ""
    }
      </div>
    </div>
    <div class="meta"><span class="name"></span><span class="sub"></span></div>
    <div class="status" hidden></div>`,
  );
  e.tabIndex = 0;
  e.setAttribute("role", "button");
  e.dataset.key = key;
  const open = (msg = ["openSpace", key]) => flyDesk(e, () => send(...msg));
  e.addEventListener("click", (ev) => {
    if (ev.target.closest(".close")) return void send("closeSpace", key);
    if (ev.target.closest(".pin")) return void send("pin", key);
    if (ev.target.closest(".cb")) {
      return void send("toggleSpace", { key, state: e.dataset.state });
    }
    const f = ev.target.closest(".mtab[data-id]");
    if (f) return void open(["openTab", { key, id: Number(f.dataset.id) }]);
    open();
  });
  e.addEventListener("keydown", (ev) => {
    if (ev.target === e && (ev.key === "Enter" || ev.key === " ")) {
      ev.preventDefault();
      open();
    }
  });
  e.querySelector(".shot").decoding = "async";
  e.querySelector(".shot").addEventListener("error", (ev) => {
    ev.target.hidden = true;
    e.querySelector(".blank").hidden = false;
  });
  // Drag a card and the others make room as it goes.
  e.draggable = true;
  e.addEventListener("dragstart", (ev) => {
    drag = { key, order: shownOrder(), done: false };
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", String(key));
    requestAnimationFrame(() => {
      if (drag?.key === key) e.classList.add("drag");
    });
  });
  e.addEventListener("dragend", () => {
    e.classList.remove("drag");
    const d = drag;
    drag = null;
    if (d && !d.done) renderPanel();
  });
  e.addEventListener("dragover", (ev) => {
    if (!drag || drag.key === key) return;
    ev.preventDefault();
    const r = e.getBoundingClientRect();
    move(key, ev.clientX > r.left + r.width / 2);
  });
  e.addEventListener("drop", (ev) => {
    ev.preventDefault();
    dropped();
  });
  return e;
}
let drag = null;
const shownOrder = () => state.panel.cards.map((c) => c.key);
function move(target, after) {
  const o = drag.order.filter((k) => k !== drag.key);
  const i = target == null ? o.length : o.indexOf(target) + (after ? 1 : 0);
  o.splice(i, 0, drag.key);
  if (o.join() === drag.order.join()) return;
  drag.order = o;
  orderChildren($("#grid"), [...o, "add"].map((k) => cards.get(k)));
  place();
}
function dropped() {
  if (!drag) return;
  drag.done = true;
  send("reorder", drag.order);
}

/** Animate a page into its Desk, or open the Desk at the end of the reverse trip.
 *  A click during the overview's entrance takes precedence over the animation. */
let cancelFlight;
function flyDesk(card, open) {
  cancelFlight?.();
  const thumb = card.querySelector(".thumb");
  if (calm() || card.classList.contains("private") || (!open && thumb.querySelector(".shot").hidden)) return open?.();
  for (const animation of card.getAnimations()) animation.cancel();

  // Size the copy once to match the real page and animate only its transform.
  const bounds = thumb.getBoundingClientRect();
  const view = thumb.querySelector(".view").getBoundingClientRect();
  if (!view.width) return open?.();
  const page = $("#frame").getBoundingClientRect();
  const header = (view.top - bounds.top) * page.width / view.width;
  const top = page.top - header;
  const height = page.height + header;
  const copy = thumb.cloneNode(true);
  copy.className = "thumb flying";
  copy.inert = true;
  for (const x of copy.querySelectorAll(".tools, .cbar")) x.remove();
  copy.querySelector(".shot").decoding = "sync";
  Object.assign(copy.querySelector(".view").style, {
    aspectRatio: "auto",
    height: page.height + "px",
  });
  Object.assign(copy.style, {
    left: page.left + "px",
    top: top + "px",
    width: page.width + "px",
    height: height + "px",
  });
  document.body.append(copy);
  thumb.style.opacity = "0";

  const sx = bounds.width / page.width, sy = bounds.height / height;
  const small = {
    transform: `translate(${bounds.left - page.left}px, ${bounds.top - top}px) scale(${sx}, ${sy})`,
    borderRadius: `${12 / sx}px / ${12 / sy}px`,
  };
  const large = { transform: "none", borderRadius: state.strip.gutter ? "0 0 12px 12px" : "0px" };
  const duration = open ? 230 : 320;
  copy.animate(open ? [small, large] : [large, small], {
    duration,
    easing: open ? "cubic-bezier(.3, .7, .15, 1)" : EXPO,
    fill: "forwards",
  });
  const fade = [{ opacity: 1 }, { opacity: 0 }];
  copy.querySelector(".mini").animate(
    fade,
    open ? { duration: 130, fill: "forwards" } : { duration: 180, direction: "reverse", delay: 80, fill: "backwards" },
  );
  const panelFade = open && $("#panel").animate(fade, { duration: 165, fill: "forwards" });
  let timer;
  const clear = () => {
    clearTimeout(timer);
    copy.remove();
    panelFade?.cancel();
    thumb.style.opacity = "";
    cancelFlight = null;
  };
  cancelFlight = clear;
  // Animations can pause when the window loses visibility. Navigation must still finish.
  timer = setTimeout(() => {
    if (!open || !card.isConnected || card.hidden || card.inert) return clear();
    open();
    // The next state removes the copy. Also recover if the chosen tab disappeared.
    timer = setTimeout(clear, 220);
  }, duration);
}

/** A Desk the clean-up would close. */
const finished = (c) => c.state === "done" && c.by === "agent" && !c.pinned && !c.current;
const STATES = { all: t("all"), agent: t("working"), wait: t("needsYou"), done: t("done") };
const inState = (c, f) => f === "all" || (c.state === f && (f !== "done" || c.by === "agent"));
const matches = (c) => {
  if (!inState(c, filter) || (who !== "all" && c.profile.id !== who)) return false;
  if (!query) return true;
  const q = query.toLowerCase();
  return [c.name, c.profile.name, c.status, ...c.tabs.flatMap((tb) => [tb.title, tb.url])].some((x) =>
    (x || "").toLowerCase().includes(q)
  );
};
function renderBusyCount(count) {
  const busy = $("#busy");
  busy.hidden = !count && filter !== "agent";
  const number = busy.querySelector("b");
  if (number.textContent !== String(count)) {
    const up = Number(number.textContent) < count;
    txt(number, String(count));
    if (!calm()) {
      number.animate([{
        transform: `translateY(${up ? 70 : -70}%)`,
        opacity: 0,
        filter: "blur(2px)",
      }, {
        transform: "none",
        opacity: 1,
        filter: "blur(0px)",
      }], { duration: 360, easing: EXPO });
    }
  }
  busy.classList.toggle("on", filter === "agent");
  busy.setAttribute("aria-pressed", filter === "agent");
}

function renderFilters() {
  renderBusyCount(state.counts.agent);
  const box = $("#filters");
  if (!box.querySelector("button")) {
    for (const [k, label] of Object.entries(STATES)) {
      const b = el("button", "seg " + k, `<span></span><b></b>`);
      b.dataset.f = k;
      b.querySelector("span").textContent = label;
      b.addEventListener("click", () => {
        filter = k;
        renderPanel();
      });
      box.append(b);
    }
  }
  for (const b of box.querySelectorAll("button")) {
    const k = b.dataset.f;
    const c = k === "all" ? 0 : state.counts[k];
    txt(b.querySelector("b"), c ? cap(c) : "");
    b.classList.toggle("on", k === filter);
    b.setAttribute("aria-pressed", k === filter);
  }
  // One white knob slides under the chosen filter, as in a macOS segmented control.
  let knob = box.querySelector(".knob");
  if (!knob) {
    knob = el("i", "knob");
    box.prepend(knob);
  }
  const on = box.querySelector(".seg.on");
  const x = on?.offsetLeft, w = on?.offsetWidth;
  if (w && knob.dataset.at !== x + "/" + w) {
    knob.classList.toggle("set", !knob.dataset.at);
    knob.dataset.at = x + "/" + w;
    knob.style.width = w + "px";
    knob.style.transform = `translateX(${x}px)`;
  }
  // Profiles: a filter of their own, beside the state filter.
  if (!state.profiles.some((p) => p.id === who)) who = "all";
  const multi = state.profiles.length > 1;
  $("#pfilter").parentElement.hidden = !multi;
  if (!multi) return;
  const shown = who === "all" ? state.profiles : state.profiles.filter((p) => p.id === who);
  const fsig = shown.slice(0, 3).map((p) => p.name + p.color).join();
  const faces = $("#pfilter .faces");
  if (faces.dataset.sig !== fsig) {
    faces.dataset.sig = fsig;
    faces.replaceChildren(
      ...shown.slice(0, 3).map((p) => {
        const a = el("i", "avatar");
        face(a, p);
        return a;
      }),
    );
  }
  txt($("#pfilter .label"), who === "all" ? t("allProfiles") : shown[0].name);
}
// The profile controls can wrap to the start of another row in a narrow window.
function fitProfileMenu() {
  const menu = $("#row .menu:not([hidden])");
  if (!menu) return;
  const anchor = menu.parentElement.getBoundingClientRect();
  menu.classList.toggle("align-left", anchor.right < menu.offsetWidth + 12);
  menu.style.maxHeight = (innerHeight - anchor.bottom - 20) + "px";
}
addEventListener("resize", fitProfileMenu);

function profileMenu(open) {
  const m = $("#pmenu");
  open = open && !!state.panel;
  m.hidden = !open;
  $("#pfilter").setAttribute("aria-expanded", open);
  if (!open) return;
  const item = (id, label, count, p) => {
    const b = el(
      "button",
      id === who ? "on" : "",
      `<span class="faces"></span><span class="label"></span><span class="count"></span>`,
    );
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", id === who);
    b.querySelector(".label").textContent = label;
    b.title = label;
    b.querySelector(".count").textContent = count;
    b.querySelector(".faces").append(...(p ? [p] : state.profiles.slice(0, 3)).map((x) => {
      const a = el("i", "avatar");
      face(a, x);
      return a;
    }));
    b.addEventListener("click", () => {
      who = id;
      profileMenu(false);
      renderPanel();
    });
    return b;
  };
  const spacesIn = (id) => state.panel.cards.filter((c) => id === "all" || c.profile.id === id).length;
  const manage = el("button", "manage", `<span>${t("manageProfiles")}</span>`);
  manage.id = "manage";
  manage.addEventListener("click", () => {
    profileMenu(false);
    sheet(true);
  });
  m.replaceChildren(
    item("all", t("allProfiles"), spacesIn("all")),
    ...state.profiles.map((p) => item(p.id, p.name, spacesIn(p.id), p)),
    el("hr"),
    manage,
  );
  fitProfileMenu();
}
function renderAttention(list) {
  const box = $("#attention");
  const show = list.length && filter === "all" && !query;
  box.hidden = !show;
  if (!show) return;
  const sig = JSON.stringify(list.map((c) => [c.key, c.name, c.status, c.url, c.fav]));
  const ul = box.querySelector("ul");
  if (ul.dataset.sig === sig) return;
  ul.dataset.sig = sig;
  ul.replaceChildren(...list.map((c) => {
    const li = el(
      "li",
      "",
      `<span class="fav"></span><span class="what"><b></b><span></span></span><button class="pill primary">${
        t("open")
      }</button>`,
    );
    favicon(li.querySelector(".fav"), c.url, c.fav);
    li.querySelector("b").textContent = c.name;
    li.querySelector(".what span").textContent = c.status || t("needsStep");
    li.title = t("openThisSpace");
    li.addEventListener("click", () => {
      const card = cards.get(c.key);
      if (card && !card.hidden) card.click();
      else send("openSpace", c.key);
    });
    return li;
  }));
}

function renderMiniTabs(strip, c) {
  const few = c.tabs.slice(0, 3);
  const active = c.tabs.find((tb) => tb.id === c.active);
  if (active && !few.includes(active)) few[2] = active;
  const sig = JSON.stringify([
    few.map((tb) => [tb.id, tb.url, tb.fav, tb.title]),
    c.tabs.length,
    c.active,
  ]);
  if (strip.dataset.sig === sig) return;
  strip.dataset.sig = sig;
  const tabs = few.map((tb) => {
    const tab = el("span", "mtab", '<span class="fav"></span><span class="mt"></span>');
    tab.classList.toggle("on", tb.id === c.active);
    tab.dataset.id = tb.id;
    tab.title = tb.title;
    favicon(tab.querySelector(".fav"), tb.url, tb.fav);
    tab.querySelector(".mt").textContent = tb.title;
    return tab;
  });
  if (c.tabs.length > few.length) {
    const more = el("span", "more");
    more.textContent = "+" + (c.tabs.length - few.length);
    tabs.push(more);
  }
  strip.replaceChildren(...tabs);
}

function renderCard(e, c) {
  e.dataset.state = c.state || "";
  for (const k of ["agent", "wait", "user", "done"]) {
    e.classList.toggle(k, c.state === k);
  }
  e.classList.toggle("current", c.current);
  e.classList.toggle("finished", finished(c));
  e.classList.toggle("private", c.profile.private);
  // A picture arrives only when it changes; until then the card keeps the one it has.
  const shot = e.querySelector(".shot");
  if (c.shot !== undefined) img(shot, c.shot);
  const blank = e.querySelector(".blank");
  blank.hidden = !shot.hidden;
  const h = host(c.url);
  if (!blank.hidden) {
    favicon(blank.querySelector(".fav"), c.url, c.fav);
    txt(blank.querySelector(".host"), c.profile.private ? t("privatePreview") : h || t("newTab"));
    if (blank.dataset.h !== h) {
      blank.dataset.h = h;
      blank.style.setProperty("--h", hue(h));
    }
    blank.classList.toggle("plain", !h);
  }
  const cbar = e.querySelector(".cbar");
  const word = c.state === "done" && c.by !== "agent" ? "" : BADGE[c.state] || "";
  cbar.hidden = !word;
  txt(cbar.querySelector(".ct"), word);
  const cb = cbar.querySelector(".cb");
  cb.hidden = !["agent", "wait", "user"].includes(c.state);
  txt(cb, c.state === "agent" ? t("takeOver") : t("returnToAgent"));
  txt(e.querySelector(".name"), c.name);
  if (e.title !== c.name) e.title = c.name;
  const st = e.querySelector(".status");
  st.hidden = !c.status || !c.state;
  txt(st, c.status);
  // The profile only tells Desks apart when there is more than one.
  const byProfile = state.profiles.length > 1 && !c.profile.private;
  txt(e.querySelector(".sub"), byProfile ? c.profile.name : t("tabsN", c.tabCount ?? c.tabs.length));
  txt(e.querySelector(".mh"), h ? h : t("addressPh"));
  e.querySelector(".maddr").classList.toggle("empty", !h);
  const pin = e.querySelector(".pin");
  if (pin) {
    pin.setAttribute("aria-pressed", c.pinned);
    pin.title = c.pinned ? t("keptTip") : t("keepSpace");
  }
  renderMiniTabs(e.querySelector(".mtabs"), c);
}

function syncCards(desks) {
  const keys = new Set(desks.map((c) => c.key));
  keys.add("add");
  const grid = $("#grid");
  for (const [k, e] of cards) {
    if (!keys.has(k)) {
      cards.delete(k);
      leave(e, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.9 }], 200);
    }
  }
  // A Desk may appear or disappear while the pointer is down. Never commit an out-of-date order.
  if (drag && (drag.order.length !== desks.length || drag.order.some((k) => !keys.has(k)))) {
    cards.get(drag.key)?.classList.remove("drag");
    drag = null;
  }
  const order = drag ? [...drag.order, "add"] : keys;
  for (const k of order) {
    if (!cards.has(k)) cards.set(k, makeCard(k));
  }
  orderChildren(grid, Array.from(order, (k) => cards.get(k)));
}

function renderPanel() {
  const p = state.panel;
  const panel = $("#panel");
  const wasOpen = !panel.hidden;
  if (!!p !== wasOpen) {
    panel.hidden = !p;
    $("#strip").inert = !!p;
    $("#toolbar").inert = !!p;
  }
  if (!p) {
    if (!wasOpen) return;
    cancelFlight?.();
    drag = null;
    searchOpen = false;
    pickMenu(false);
    $("#sheet").hidden = true;
    panel.classList.remove("leaving");
    profileMenu(false);
    for (const e of cards.values()) delete e.dataset.at;
    return;
  }
  $("#cleanUp").hidden = !p.cards.some(finished);
  const compact = p.cards.length <= 4 && state.profiles.length < 2 && $("#cleanUp").hidden;
  panel.classList.toggle("few", compact && filter === "all" && !query && !searchOpen);
  renderFilters();
  fitProfileMenu();
  syncCards(p.cards);
  let shown = 0;
  const add = cards.get("add");
  add.hidden = filter !== "all" || !!query;
  const profile = who === "all" ? state.space.profile : state.profiles.find((x) => x.id === who);
  const label = add.querySelector(".in");
  txt(label, state.profiles.length > 1 || profile.private ? t("inProfile", profile.name) : t("newSpace"));
  label.title = label.textContent;
  for (const c of p.cards) {
    const e = cards.get(c.key);
    const ok = matches(c);
    if (!ok) delete e.dataset.at;
    e.hidden = !ok;
    if (ok) shown++;
    renderCard(e, c);
  }
  renderAttention(p.cards.filter((c) => c.state === "wait" && (who === "all" || c.profile.id === who)));
  txt($("#count"), t("spacesN", p.cards.length));
  $("#empty").hidden = shown > 0 || (filter === "all" && !query);
  const hint = $("#hint");
  hint.hidden = p.cards.length > 1 || !p.hint || !!query || filter !== "all";
  if (!hint.hidden && hint.querySelector("code")?.textContent !== p.hint) {
    hint.replaceChildren(
      Object.assign(el("b"), { textContent: t("noAgentYet") }),
      Object.assign(el("span"), { textContent: t("askAgentRun") }),
      Object.assign(el("code"), { textContent: p.hint }),
    );
  }
  place(wasOpen);
  if (!wasOpen) {
    const cur = [...cards.values()].find((e) => e.classList.contains("current") && !e.hidden);
    if (cur) flyDesk(cur);
    requestAnimationFrame(() => requestAnimationFrame(() => send("panelShown")));
  }
  renderProfiles();
}
const newSpace = (id) => send("newSpace", id ?? (who !== "all" ? who : state.space.profile.id));
function pickMenu(open) {
  const m = $("#pickMenu");
  m.hidden = !open;
  $("#pick").setAttribute("aria-expanded", open);
  if (!open) return;
  m.replaceChildren(
    Object.assign(el("div", "head"), { textContent: t("newSpaceIn") }),
    ...[...state.profiles, state.private].map((p) => {
      const b = el("button", "", `<span class="faces"><i class="avatar"></i></span><span class="label"></span>`);
      b.setAttribute("role", "menuitem");
      face(b.querySelector(".avatar"), p);
      b.querySelector(".label").textContent = p.name;
      b.title = p.name;
      b.addEventListener("click", () => {
        pickMenu(false);
        newSpace(p.id);
      });
      return b;
    }),
  );
  fitProfileMenu();
  m.querySelector("button")?.focus();
}
/** Arrow keys move between cards by where they sit on screen. */
function step(key) {
  const all = [...cards.values()].filter((e) => !e.hidden && !e.classList.contains("leaving"));
  if (!all.length) return;
  const from = document.activeElement?.closest?.(".card");
  if (!from || !all.includes(from)) return void (all.find((e) => e.classList.contains("current")) || all[0]).focus();
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  let best, score = Infinity;
  for (const e of all) {
    if (e === from) continue;
    const b = e.getBoundingClientRect();
    const dx = b.left + b.width / 2 - ax, dy = b.top + b.height / 2 - ay;
    const along = dx * dir[0] + dy * dir[1];
    if (along <= 4) continue;
    const s = along + Math.abs(dx * dir[1] + dy * dir[0]) * 2.5;
    if (s < score) {
      score = s;
      best = e;
    }
  }
  if (best) {
    best.focus();
    best.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }
}

// ---- profiles ----------------------------------------------------------------------
function renderProfiles() {
  if ($("#sheet").hidden) return;
  const box = $("#plist");
  const sig = JSON.stringify(state.profiles);
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.replaceChildren(...state.profiles.map((p) => {
    const li = el(
      "li",
      "",
      `<button class="avatar" title="${t("changeColour")}" aria-label="${
        t("changeColour")
      }"></button><input maxlength="40" aria-label="${
        t("profileName")
      }"><span class="uses"></span><button class="del" title="${t("deleteProfile")}" aria-label="${
        t("deleteProfile")
      }">${X}</button>`,
    );
    const a = li.querySelector(".avatar");
    face(a, p);
    a.title = t("changeColour");
    a.addEventListener(
      "click",
      () =>
        send("colorProfile", {
          id: p.id,
          color: state.palette[(state.palette.indexOf(p.color) + 1) % state.palette.length],
        }),
    );
    const name = li.querySelector("input");
    name.value = p.name;
    name.addEventListener("change", () => {
      if (name.value.trim()) send("renameProfile", { id: p.id, name: name.value });
      else name.value = p.name;
    });
    name.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") name.blur();
    });
    li.querySelector(".uses").textContent = p.isDefault
      ? t("defaultProfile") + " · " + t("spacesN", p.spaces)
      : t("spacesN", p.spaces);
    const del = li.querySelector(".del");
    del.hidden = p.isDefault;
    del.disabled = p.spaces > 0;
    if (p.spaces) del.title = t("closeSpacesFirst");
    del.addEventListener("click", () => {
      if (del.dataset.sure) send("deleteProfile", p.id);
      else {
        del.dataset.sure = 1;
        del.classList.add("sure");
        del.textContent = t("deleteLogins");
        setTimeout(() => {
          box.dataset.sig = "";
          renderProfiles();
        }, 3500);
      }
    });
    return li;
  }));
}
const sheet = (open) => {
  const box = $("#sheet");
  if (!open && !box.hidden && !calm()) {
    box.classList.add("leaving");
    return void setTimeout(() => {
      box.classList.remove("leaving");
      box.hidden = true;
    }, 160);
  }
  box.hidden = !open;
  $("#notice").textContent = "";
  if (open) {
    $("#plist").dataset.sig = "";
    renderProfiles();
    $("#pname").focus();
  }
};

// A navigation or download update does not invalidate every tab, nor should a new thumbnail reflow the grid.
const sameList = (a, b, same) => a.length === b.length && a.every((item, i) => same(item, b[i]));
const sameTab = (a, b) =>
  a.id === b.id && a.url === b.url && a.title === b.title && a.fav === b.fav &&
  a.loading === b.loading && a.sound === b.sound;
const sameProfile = (a, b) =>
  a.id === b.id && a.name === b.name && a.color === b.color &&
  a.private === b.private && a.spaces === b.spaces;
const sameCard = (a, b) =>
  a.key === b.key && a.current === b.current && a.active === b.active &&
  a.pinned === b.pinned &&
  a.state === b.state && a.by === b.by && a.status === b.status &&
  a.name === b.name && a.tabCount === b.tabCount &&
  a.url === b.url && a.fav === b.fav && sameProfile(a.profile, b.profile) &&
  sameList(a.tabs, b.tabs, sameTab);
function updatePanel(previous, s) {
  if (!s.panel && !previous?.panel) return;
  if (
    !s.panel || !previous?.panel || previous.panel.hint !== s.panel.hint ||
    !sameList(previous.profiles, s.profiles, sameProfile) ||
    !sameList(previous.panel.cards, s.panel.cards, sameCard)
  ) return renderPanel();
  for (const c of s.panel.cards) {
    if (!c.profile.private && c.shot !== undefined) renderCard(cards.get(c.key), c);
  }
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
    omniClose();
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
  updatePanel(previous, s);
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
  const url = tab?.url ?? "";
  // Never replace what the user is typing, unless they have moved to another tab.
  const address = $("#url");
  // The field stays the active element after the page has taken the keyboard, so ask whether its text was touched, too.
  const typing = document.activeElement === address && (address.matches(":focus") || address.value !== shownUrl);
  if ((switchedTab || !typing) && address.value !== url) address.value = url;
  if (shownUrl !== url || document.body.classList.contains("loading") !== !!tab?.loading) {
    renderAddress(url, tab?.loading);
  }
  shownUrl = url;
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
$("#address").addEventListener("submit", (e) => {
  e.preventDefault();
  omniGo(omni.sel >= 0 ? omni.items[omni.sel] : null);
});
$("#url").addEventListener("input", () => {
  const u = $("#url");
  omni.typed = u.value;
  omni.sel = -1;
  if (!u.value.trim()) return omniClose();
  send("suggest", u.value);
});
$("#url").addEventListener("blur", omniClose);
$("#busy").querySelector(".ci").innerHTML = BURST;
$("#busy").addEventListener("click", () => {
  filter = filter === "agent" ? "all" : "agent";
  renderPanel();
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
$("#pretty").addEventListener("mousedown", (e) => {
  e.preventDefault();
  $("#url").focus();
});
// Selecting also focuses, so only a field still in focus is selected: by then the tab search may have taken over.
$("#url").addEventListener(
  "focus",
  ({ target }) => setTimeout(() => document.activeElement === target && target.select(), 0),
);
$("#url").addEventListener("keydown", (e) => {
  const u = $("#url");
  deleting = e.key === "Backspace" || e.key === "Delete";
  if (e.key === "Escape") {
    if (omni.open) {
      u.value = omni.typed;
      omniClose();
    } else {
      u.value = shownUrl || "";
      u.blur();
      send("focusPage");
    }
    return;
  }
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && omni.open && omni.items.length) {
    e.preventDefault();
    const n = omni.items.length;
    omni.sel = e.key === "ArrowDown" ? (omni.sel + 1) % n : (omni.sel <= 0 ? n : omni.sel) - 1;
    const it = omni.items[omni.sel];
    u.value = it.kind === "ask" ? omni.typed : it.url;
    omniPaint();
  }
});
$("#q").addEventListener("input", () => {
  query = $("#q").value.trim();
  $("#clearQ").hidden = !query;
  renderPanel();
});
// Keep the controls visible when focus moves from search to a filter or a result.
function focusSearch() {
  if (!$("#sheet").hidden) return;
  searchOpen = true;
  $("#panel").classList.remove("few");
  $("#q").focus();
  $("#q").select();
  renderFilters();
}

function clearSearch() {
  $("#q").value = "";
  query = "";
  $("#clearQ").hidden = true;
  renderPanel();
}
$("#clearQ").addEventListener("mousedown", (e) => e.preventDefault());
$("#clearQ").addEventListener("click", () => {
  focusSearch();
  clearSearch();
});
$("#newSpace").addEventListener("click", () => newSpace());
$("#pick").addEventListener("click", (e) => {
  e.stopPropagation();
  profileMenu(false);
  pickMenu($("#pickMenu").hidden);
});
$("#pfilter").addEventListener("click", (e) => {
  e.stopPropagation();
  pickMenu(false);
  profileMenu($("#pmenu").hidden);
});
$("#cleanUp").addEventListener("click", () => send("cleanUp"));
for (const [type, on] of [["pointerenter", true], ["pointerleave", false]]) {
  // Before it is pressed, the Desks it would close step back.
  $("#cleanUp").addEventListener(type, () => $("#grid").classList.toggle("sweeping", on));
}
$("#sheetDone").addEventListener("click", () => sheet(false));
$("#sheet").addEventListener("mousedown", (e) => {
  if (e.target === $("#sheet")) sheet(false);
});
$("#padd").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = $("#pname").value.trim();
  if (v) {
    send("addProfile", v);
    $("#pname").value = "";
  }
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".menu")) {
    pickMenu(false);
    profileMenu(false);
    dlMenu(false);
  }
});
document.addEventListener("keydown", (e) => {
  if (!state?.panel) return;
  const typing = e.target.closest?.("input, textarea");
  if (e.key === "Escape") {
    if (!$("#pickMenu").hidden || !$("#pmenu").hidden) {
      pickMenu(false);
      profileMenu(false);
    } else if (!$("#sheet").hidden) sheet(false);
    else if ($("#q").value) {
      searchOpen = false;
      $("#q").blur();
      clearSearch();
    } else send("togglePanel");
    return;
  }
  if (!$("#sheet").hidden || typing) {
    if (typing && e.key === "ArrowDown" && e.target === $("#q")) {
      e.preventDefault();
      step("ArrowDown");
    }
    return;
  }
  if (e.key.startsWith("Arrow")) {
    e.preventDefault();
    step(e.key);
    return;
  }
  // Typing anywhere on the board searches it.
  if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== " ") {
    focusSearch();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === "f") {
    e.preventDefault();
    focusSearch();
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
browser.on("openProfiles", () => sheet(true));
browser.on("panelLeaving", () => {
  cancelFlight?.();
  pickMenu(false);
  profileMenu(false);
  $("#panel").classList.add("leaving");
});
const clearNotice = () => {
  clearTimeout(noticeTimer);
  notice = null;
  renderAsk(state?.panel ? null : state?.ask);
};
browser.on("notice", (said) => {
  if (!$("#sheet").hidden) return void ($("#notice").textContent = said.text);
  notice = said;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(clearNotice, 10000);
  renderAsk(state?.panel ? null : state?.ask);
});
send("ready");
