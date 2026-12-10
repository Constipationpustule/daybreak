// The window's own chrome: tab strip, toolbar, the board of Desks and the profile sheet. The main process sends
// state; clicks go back.
const $ = (s) => document.querySelector(s);
const send = (name, arg) => browser.send(name, arg);
// The language comes in the page's address (the main process reloads this page when it changes); words are looked up by key.
const LANG = I18N.pick(new URLSearchParams(location.search).get("lang") || "en");
const t = I18N.make(LANG);
document.documentElement.lang = LANG;
I18N.apply(t, document);
const X = `<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2 2 8"/></svg>`;
const PIN =
  `<svg viewBox="0 0 20 20"><path d="M7.5 3.5h5l-.75 4.25L14.5 10.5v1.25h-9V10.5l2.75-2.75zM10 11.75v4.75"/></svg>`;
const BADGE = { agent: t("agentInControl"), wait: t("needsYou"), user: t("youInControl"), done: t("done") };
// The agent mark (as in the app icon): a pointer with a ring of dashes round its tip.
const BURST = `<svg viewBox="0 0 22 22" class="burst">${
  [0, 45, 90, 180, 225, 270, 315].map((a) => `<path class="d" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`)
    .join("")
}<path class="p" d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z"/></svg>`;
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
const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const img = (e, src) => {
  if (e.getAttribute("src") !== (src || null)) {
    if (src) e.src = src;
    else e.removeAttribute("src");
  }
  e.hidden = !src;
};
const host = (url) => {
  try {
    const u = new URL(url);
    return u.protocol.startsWith("http") ? u.host.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
};
const cap = (n) => (n > 9 ? "9+" : String(n));
const hue = (s) => {
  let n = 0;
  for (const c of s || "") n = (n * 31 + c.charCodeAt(0)) % 360;
  return n;
};
// Write only what changed: an unchanged page then costs nothing to update, however often state arrives.
const txt = (e, v) => {
  v = v ?? "";
  if (e.textContent !== v) e.textContent = v;
};
/** A private Desk's mark: a hat and glasses, never an initial. */
const INCOGNITO =
  `<svg viewBox="0 0 16 16" class="incognito"><path d="M2.6 7.4h10.8M4.6 7.2l1.1-3.6h4.6l1.1 3.6"/><circle cx="5.1" cy="10.7" r="1.9"/><circle cx="10.9" cy="10.7" r="1.9"/><path d="M7 10.4c.6-.4 1.4-.4 2 0"/></svg>`;
const face = (e, p) => {
  const k = p.name + p.color;
  if (e.dataset.face === k) return;
  e.dataset.face = k;
  if (p.private) e.innerHTML = INCOGNITO;
  else e.textContent = (p.name.trim()[0] || "?").toUpperCase();
  e.style.setProperty("--c", p.color);
  e.title = p.name;
};
/** A site with no icon gets its initial on a colour of its own; an empty tab gets a quiet mark. */
function mark(e, url, on) {
  const k = on ? "1" + url : "0";
  if (e.dataset.m === k) return;
  e.dataset.m = k;
  e.hidden = !on;
  if (!on) return;
  const h = host(url);
  e.classList.toggle("plain", !h);
  e.textContent = h ? h[0].toUpperCase() : "";
  e.style.setProperty("--h", hue(h));
}
/** A site's icon, or its initial when it has none (or its icon fails to load). */
function favicon(box, url, fav) {
  let i = box.querySelector("img"), d = box.querySelector(".dot");
  if (!i) {
    i = el("img");
    i.alt = "";
    i.addEventListener("error", () => {
      i.hidden = true;
      mark(d, box.dataset.url, true);
    });
    d = el("i", "dot");
    box.append(i, d);
  }
  box.dataset.url = url || "";
  img(i, fav);
  mark(d, url, !fav);
}
let state, shownUrl, lastActive, filter = "all", who = "all", query = "";
// No motion when the user asked for none, or when the window is not being drawn (its timers barely run then).
const calm = () =>
  document.documentElement.classList.contains("still") || matchMedia("(prefers-reduced-motion: reduce)").matches ||
  document.visibilityState !== "visible";
const EXPO = "cubic-bezier(.16, 1, .3, 1)";
/** Let an element play its way out, then drop it. */
function leave(e, frames, ms, then) {
  if (calm()) {
    e.remove();
    then?.();
    return;
  }
  e.classList.add("leaving");
  e.animate(frames, { duration: ms, easing: "ease-in", fill: "forwards" }).finished.then(() => {
    e.remove();
    then?.();
  }, () => e.remove());
}

// ---- tab strip -------------------------------------------------------------------
const tabEls = new Map();
function renderTabs() {
  const box = $("#tabs");
  const ids = new Set(state.tabs.map((t) => t.id));
  const sameSpace = box.dataset.space === String(state.space.key);
  box.dataset.space = state.space.key;
  box.classList.toggle("still", !sameSpace); // another Desk's tabs simply replace these
  for (const [id, e] of tabEls) {
    if (!ids.has(id)) {
      tabEls.delete(id);
      if (!sameSpace) {
        e.remove();
        continue;
      }
      const w = e.offsetWidth;
      leave(e, [{ width: w + "px", minWidth: 0, flexBasis: w + "px", opacity: 1 }, {
        width: 0,
        minWidth: 0,
        flexBasis: 0,
        paddingLeft: 0,
        paddingRight: 0,
        marginRight: "-3px",
        opacity: 0,
      }], 170);
    }
  }
  const living = () => [...box.children].filter((c) => !c.classList.contains("leaving"));
  state.tabs.forEach((tb, i) => {
    let e = tabEls.get(tb.id);
    if (!e) {
      e = el(
        "div",
        "tab",
        `<span class="fav"></span><span class="title"></span><button class="snd" hidden><svg viewBox="0 0 20 20"><path d="M4 8v4h2.6l3.4 3V5L6.6 8z"/><path class="w" d="M13 7.5a3.6 3.6 0 0 1 0 5M15 5.5a6.4 6.4 0 0 1 0 9"/><path class="m" d="m13 8 4 4M17 8l-4 4"/></svg></button><button class="x" title="${
          t("closeTabTip")
        }" aria-label="${t("closeTabAria")}">${X}</button>`,
      );
      e.querySelector(".snd").addEventListener("click", (ev) => {
        ev.stopPropagation();
        send("muteTab", tb.id);
      });
      e.tabIndex = 0;
      e.setAttribute("role", "tab");
      e.addEventListener("mousedown", (ev) => {
        if (ev.target.closest(".x, .snd")) return;
        if (ev.button === 1) send("closeTab", tb.id);
        else if (ev.button === 0) {
          send("selectTab", tb.id);
          dragTab(e, ev, tb.id);
        }
      });
      e.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        send("tabMenu", tb.id);
      });
      e.querySelector(".x").addEventListener("click", (ev) => {
        ev.stopPropagation();
        send("closeTab", tb.id);
      });
      e.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") send("selectTab", tb.id);
      });
      tabEls.set(tb.id, e);
    }
    const at = living()[i];
    if (at !== e) box.insertBefore(e, at || null);
    e.classList.toggle("on", tb.id === state.active);
    e.classList.toggle("loading", tb.loading);
    e.setAttribute("aria-selected", tb.id === state.active);
    e.title = tb.title;
    favicon(e.querySelector(".fav"), tb.url, tb.fav);
    txt(e.querySelector(".title"), tb.title);
    const snd = e.querySelector(".snd");
    snd.hidden = !tb.sound;
    snd.classList.toggle("off", tb.sound === "muted");
    snd.title = tb.sound === "muted" ? t("unmuteTab") : t("muteTab");
  });
}

/** Drag a tab along the strip: the others step aside as it passes, and it stays where it is dropped. */
function dragTab(e, ev, id) {
  const box = $("#tabs");
  const all = [...box.children].filter((c) => !c.classList.contains("leaving"));
  const from = all.indexOf(e);
  if (from < 0 || all.length < 2) return;
  const x0 = ev.clientX, w = e.offsetWidth + 2, lefts = all.map((c) => c.offsetLeft);
  let to = from, live = false;
  const move = (m) => {
    const dx = Math.max(lefts[0] - lefts[from], Math.min(lefts.at(-1) - lefts[from], m.clientX - x0));
    if (!live && Math.abs(dx) < 6) return;
    live = true;
    box.classList.add("sorting");
    e.classList.add("dragging");
    e.style.transform = `translateX(${dx}px)`;
    const mid = lefts[from] + dx + w / 2;
    to = all.reduce((n, _c, i) => (i !== from && lefts[i] + w / 2 < mid ? n + 1 : n), 0);
    all.forEach((c, i) => {
      if (i !== from) {
        c.style.transform = i < from && i >= to
          ? `translateX(${w}px)`
          : i > from && i <= to
          ? `translateX(${-w}px)`
          : "";
      }
    });
  };
  const up = () => {
    removeEventListener("mousemove", move);
    removeEventListener("mouseup", up);
    if (!live) return;
    box.classList.remove("sorting");
    for (const c of all) {
      c.classList.remove("dragging");
      c.style.transform = "";
    }
    if (to !== from) {
      box.insertBefore(e, to > from ? all[to].nextSibling : all[to]);
      send("moveTab", { id, index: to });
    }
  };
  addEventListener("mousemove", move);
  addEventListener("mouseup", up);
}

// ---- what hangs below the toolbar, over the page: the main process puts this page on top while any of it shows -------
let overlayOn = false;
function overlaySync() {
  const on = !$("#omni").hidden || !$("#dlMenu").hidden || !$("#ask").hidden;
  if (on === overlayOn) return;
  overlayOn = on;
  document.body.classList.toggle("over", on);
  send("overlay", on);
}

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
    row.style.setProperty("--i", i);
    return row;
  }));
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
let noticeText = "", noticeTimer;
function renderAsk(a) {
  const box = $("#ask");
  const sig = a ? String(a.id) : noticeText ? "notice " + noticeText : "";
  if ((box.dataset.sig || "") === sig) return;
  box.dataset.sig = sig;
  box.hidden = !a && !noticeText;
  if (!a && noticeText) {
    const ok = el("button", "pill primary");
    ok.textContent = t("doneBtn");
    ok.addEventListener("click", () => clearNotice());
    const row = el("div", "row");
    row.append(ok);
    box.replaceChildren(Object.assign(el("p"), { textContent: noticeText }), row);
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
    box.replaceChildren(say, Object.assign(el("small"), { textContent: t("remembered") }), row);
  }
  overlaySync();
}

// ---- find in page: a field in the toolbar, so the page stays yours to click ------------------------
function findOpen() {
  if (state?.panel) {
    $("#q").focus();
    $("#q").select();
    return;
  }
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
  const cols = new Array(n).fill(0);
  const jump = [];
  let fresh = 0;
  const moving = animate && !calm();
  items.forEach((e, i) => {
    // The shortest column, but cards of nearly the same height still fill a row left to right.
    const low = Math.min(...cols);
    const c = cols.findIndex((h) => h <= low + 48);
    const x = c * (cw + GX), y = cols[c];
    cols[c] += hs[i] + GY;
    const to = `translate(${x}px, ${y}px)`;
    const isNew = !e.dataset.at;
    if (e.dataset.at !== to) {
      if (isNew || !moving) {
        e.classList.add("set");
        jump.push(e);
      }
      e.style.transform = to;
      e.dataset.at = to;
    }
    if (isNew && moving) {
      e.animate([{ opacity: 0, translate: "0 14px", scale: 0.975, filter: "blur(8px)" }, {
        opacity: 1,
        translate: "0 0",
        scale: 1,
        filter: "blur(0px)",
      }], { duration: 460, delay: 30 + Math.min(fresh++, 10) * 34, easing: EXPO, fill: "backwards" });
    }
  });
  // Cards that appear or follow a resize go straight to their place; the rest glide.
  if (jump.length) {
    void grid.offsetHeight;
    for (const e of jump) e.classList.remove("set");
  }
  const H = Math.max(0, Math.max(...cols) - GY) + "px";
  if (grid.style.height !== H) grid.style.height = H;
}
new ResizeObserver(() => place(false)).observe($("#grid"));
// A soft light follows the pointer across the card under it.
let spot = 0;
$("#grid").addEventListener("mousemove", (ev) => {
  const t = ev.target.closest?.(".card:not(.add) .thumb");
  if (!t || spot) return;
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
    const go = () => newSpace();
    e.addEventListener("click", go);
    e.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        go();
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
  const open = (msg = ["openSpace", key]) => grow(e, () => send(...msg));
  e.addEventListener("click", (ev) => {
    if (ev.target.closest(".close")) return void send("closeSpace", key);
    if (ev.target.closest(".pin")) return void send("pin", key);
    if (ev.target.closest(".cb")) return void send("toggleSpace", key);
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
    requestAnimationFrame(() => e.classList.add("drag"));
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
  const grid = $("#grid");
  for (const k of [...o, "add"]) {
    const c = cards.get(k);
    if (c) grid.append(c);
  }
  place();
}
function dropped() {
  if (!drag) return;
  drag.done = true;
  send("reorder", drag.order);
}

/** The card's picture grows to fill the page it stands for, and the page takes over where the picture ends. */
let growing = false;
function grow(card, then) {
  if (growing) return;
  if (calm()) return then();
  growing = true;
  const t = card.querySelector(".thumb");
  const r = t.getBoundingClientRect();
  const v = t.querySelector(".view").getBoundingClientRect();
  const g = t.cloneNode(true);
  g.className = "thumb flying";
  for (const x of g.querySelectorAll(".tools, .cbar")) x.remove();
  // The card's page lands exactly on the real page while its little tab bar fades away. It is drawn once at full
  // size and scaled on the GPU, rather than resized (and laid out) every frame.
  const W = innerWidth, H = innerHeight - 84, m = (v.top - r.top) * (W / v.width); // the small chrome, at full width
  const gv = g.querySelector(".view");
  gv.style.aspectRatio = "auto";
  gv.style.height = H + "px";
  Object.assign(g.style, { left: "0px", top: 84 - m + "px", width: W + "px", height: m + H + "px" });
  document.body.append(g);
  t.style.visibility = "hidden";
  const sx = r.width / W, sy = r.height / (m + H);
  g.animate([{
    transform: `translate(${r.left}px, ${r.top - 84 + m}px) scale(${sx}, ${sy})`,
    borderRadius: `${12 / sx}px / ${12 / sy}px`,
  }, { transform: "none", borderRadius: "0px" }], {
    duration: 320,
    easing: "cubic-bezier(.3, .7, .15, 1)",
    fill: "forwards",
  });
  g.querySelector(".mini").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: "forwards" });
  const fade = $("#panel").animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: "forwards" });
  setTimeout(() => {
    then();
    setTimeout(() => {
      g.remove();
      fade.cancel();
      t.style.visibility = "";
      growing = false;
    }, 220);
  }, 270);
}
/** The reverse of grow: as the overview opens, the page you were on draws back into its card. */
function shrink(card) {
  if (growing || calm()) return;
  const t = card.querySelector(".thumb");
  if (t.querySelector(".shot").hidden) return; // nothing to fly without its picture
  for (const a of card.getAnimations()) a.cancel();
  growing = true;
  const r = t.getBoundingClientRect();
  const v = t.querySelector(".view").getBoundingClientRect();
  const g = t.cloneNode(true);
  g.className = "thumb flying";
  for (const x of g.querySelectorAll(".tools, .cbar")) x.remove();
  g.querySelector(".shot").decoding = "sync";
  const W = innerWidth, H = innerHeight - 84, m = (v.top - r.top) * (W / v.width);
  const gv = g.querySelector(".view");
  gv.style.aspectRatio = "auto";
  gv.style.height = H + "px";
  Object.assign(g.style, { left: "0px", top: 84 - m + "px", width: W + "px", height: m + H + "px" });
  document.body.append(g);
  t.style.visibility = "hidden";
  const sx = r.width / W, sy = r.height / (m + H);
  const fly = g.animate([{ transform: "none", borderRadius: "0px" }, {
    transform: `translate(${r.left}px, ${r.top - 84 + m}px) scale(${sx}, ${sy})`,
    borderRadius: `${12 / sx}px / ${12 / sy}px`,
  }], { duration: 460, easing: EXPO, fill: "forwards" });
  g.querySelector(".mini").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: 140, fill: "backwards" });
  const done = () => {
    g.remove();
    t.style.visibility = "";
    growing = false;
  };
  fly.finished.then(done, done);
}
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
function renderFilters() {
  const box = $("#filters");
  const n = state.counts;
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
    const c = k === "all" ? 0 : n[k];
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
function renderPanel() {
  const p = state.panel;
  const panel = $("#panel");
  const was = !panel.hidden;
  panel.hidden = !p;
  if (!p) {
    $("#sheet").hidden = true;
    panel.classList.remove("leaving");
    profileMenu(false);
    for (const e of cards.values()) delete e.dataset.at;
    return;
  }
  renderFilters();
  const list = [...p.cards, { key: "add" }];
  const keys = new Set(list.map((c) => c.key));
  const grid = $("#grid");
  let shown = 0;
  for (const [k, e] of [...cards]) {
    if (!keys.has(k)) {
      cards.delete(k);
      leave(e, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: 0.9 }], 200);
    }
  }
  const order = drag ? [...drag.order, "add"] : list.map((c) => c.key);
  for (const k of order) {
    let e = cards.get(k);
    if (!e) cards.set(k, e = makeCard(k));
    if (!drag) grid.append(e);
  }
  const pickProfile = who === "all" ? state.space.profile : state.profiles.find((x) => x.id === who);
  for (const c of list) {
    const e = cards.get(c.key);
    if (c.key === "add") {
      e.hidden = filter !== "all" || !!query;
      txt(e.querySelector(".in"), state.profiles.length > 1 ? t("inProfile", pickProfile.name) : "");
      continue;
    }
    const ok = matches(c);
    if (!ok) delete e.dataset.at;
    e.hidden = !ok;
    if (ok) shown++;
    for (const k of ["agent", "wait", "user", "done"]) e.classList.toggle(k, c.state === k);
    e.classList.toggle("current", c.current);
    e.classList.toggle("pinned", c.pinned && !c.home);
    // A picture arrives only when it changes; until then the card keeps the one it has.
    const shot = e.querySelector(".shot");
    if (c.shot !== undefined) img(shot, c.shot);
    const blank = e.querySelector(".blank");
    blank.hidden = !shot.hidden;
    const h = host(c.url);
    if (!blank.hidden) {
      favicon(blank.querySelector(".fav"), c.url, c.fav);
      txt(blank.querySelector(".host"), h || t("newTab"));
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
    txt(e.querySelector(".sub"), c.profile.name);
    txt(e.querySelector(".mh"), h ? h : t("addressPh"));
    e.querySelector(".maddr").classList.toggle("empty", !h);
    const pin = e.querySelector(".pin");
    if (pin) {
      pin.setAttribute("aria-pressed", c.pinned);
      pin.title = c.pinned ? t("keptTip") : t("keepSpace");
    }
    const strip = e.querySelector(".mtabs");
    const few = c.tabs.slice(0, 3);
    const sig = JSON.stringify([few.map((tb) => [tb.id, tb.url, tb.fav, tb.title]), c.tabs.length, c.active]);
    if (strip.dataset.sig !== sig) {
      strip.dataset.sig = sig;
      strip.replaceChildren(
        ...few.map((tb) => {
          const b = el(
            "span",
            "mtab" + (tb.id === c.active ? " on" : ""),
            `<span class="fav"></span><span class="mt"></span>`,
          );
          b.dataset.id = tb.id;
          b.title = tb.title;
          favicon(b.querySelector(".fav"), tb.url, tb.fav);
          b.querySelector(".mt").textContent = tb.title;
          return b;
        }),
        ...(c.tabs.length > 3 ? [Object.assign(el("span", "more"), { textContent: "+" + (c.tabs.length - 3) })] : []),
      );
    }
  }
  renderAttention(p.cards.filter((c) => c.state === "wait" && (who === "all" || c.profile.id === who)));
  txt($("#count"), t("spacesN", p.cards.length));
  $("#empty").hidden = shown > 0 || (filter === "all" && !query);
  $("#cleanUp").hidden = !p.cards.some((c) => c.state === "done" && c.by === "agent" && !c.pinned && !c.current);
  // With a handful of Desks the overview is just the Desks; the filters arrive when there is something to filter (or you start typing).
  panel.classList.toggle(
    "few",
    p.cards.length <= 4 && state.profiles.length < 2 && filter === "all" && !query &&
      document.activeElement !== $("#q") && $("#cleanUp").hidden,
  );
  $("#pick").hidden = false; // there is always a private Desk to choose, besides the profiles
  const hint = $("#hint");
  hint.hidden = p.cards.length > 1 || !p.hint || !!query || filter !== "all";
  if (!hint.hidden) {
    hint.replaceChildren(
      Object.assign(el("b"), { textContent: t("noAgentYet") }),
      Object.assign(el("span"), { textContent: t("askAgentRun") }),
      Object.assign(el("code"), { textContent: p.hint }),
    );
  }
  place(was);
  if (!was) {
    const cur = [...cards.values()].find((e) => e.classList.contains("current") && !e.hidden);
    if (cur) shrink(cur);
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
      b.addEventListener("click", () => {
        pickMenu(false);
        newSpace(p.id);
      });
      return b;
    }),
  );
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

function render(s) {
  state = s;
  const look = s.space.look && s.space.look.state !== "done" ? s.space.look.state : "";
  if (s.panel) {
    omniClose();
    dlMenu(false);
  }
  if (s.radius) document.documentElement.style.setProperty("--page-r", s.radius + "px");
  document.documentElement.classList.toggle("still", !!s.still);
  const cls = [
    s.mac ? "mac" : "",
    look,
    s.panel ? "board" : "",
    s.space.profile.private ? "private" : "",
    document.body.classList.contains("loading") ? "loading" : "",
    overlayOn ? "over" : "",
  ].filter(Boolean).join(" ");
  if (document.body.className !== cls) document.body.className = cls;
  renderTabs();
  renderPanel();
  $("#back").disabled = !s.nav.back;
  $("#forward").disabled = !s.nav.forward;
  const chip = $("#chip");
  chip.hidden = !s.space.key;
  txt(chip, s.space.name);
  chip.title = t("chipTip", s.space.name);
  $("#ext").hidden = !s.extensions;
  face($("#who"), s.space.profile);
  $("#who").title = t("profileTip", s.space.profile.name) + " — " + t("menuTip");
  const w = $("#nWait"), d = $("#nDone");
  w.hidden = !s.counts.wait;
  txt(w, cap(s.counts.wait));
  d.hidden = !s.counts.done || !!s.counts.wait;
  txt(d, cap(s.counts.done));
  for (const b of [$("#spaceBtn"), $("#boardBtn")]) b.classList.toggle("busy", s.counts.agent > 0);
  const busy = $("#busy");
  busy.hidden = !s.counts.agent && filter !== "agent";
  const bn = busy.querySelector("b");
  if (bn.textContent !== String(s.counts.agent)) {
    const up = Number(bn.textContent) < s.counts.agent;
    txt(bn, String(s.counts.agent));
    if (!calm()) {
      bn.animate([{ transform: `translateY(${up ? 70 : -70}%)`, opacity: 0, filter: "blur(2px)" }, {
        transform: "none",
        opacity: 1,
        filter: "blur(0px)",
      }], { duration: 360, easing: EXPO });
    }
  } // the count rolls to its new value
  busy.classList.toggle("on", filter === "agent");
  busy.setAttribute("aria-pressed", filter === "agent");
  if (s.active !== lastActive || s.panel) findClose(true);
  const star = $("#star");
  star.hidden = !s.canStar;
  star.classList.toggle("on", !!s.starred);
  star.title = s.starred ? t("bookmarkRemove") : t("bookmarkAdd");
  star.setAttribute("aria-pressed", !!s.starred);
  renderAsk(s.panel ? null : s.ask);
  renderDownloads();
  const tab = s.tabs.find((tb) => tb.id === s.active);
  const url = tab?.url ?? "";
  // Never replace what the user is typing, unless they have moved to another tab.
  if (document.activeElement !== $("#url") || s.active !== lastActive) $("#url").value = url;
  shownUrl = url;
  lastActive = s.active;
  renderAddress(url, tab?.loading);
}

$("#newTab").addEventListener("click", () => send("newTab"));
$("#spaceBtn").addEventListener("click", () => send("togglePanel"));
$("#chip").addEventListener("click", () => send("togglePanel"));
$("#boardBtn").addEventListener("click", () => send("togglePanel"));
$("#back").addEventListener("click", () => send("back"));
$("#forward").addEventListener("click", () => send("forward"));
$("#reload").addEventListener("click", () => send("reload"));
$("#who").addEventListener("click", () => send("profileMenu"));
$("#ext").addEventListener("click", () => {
  const r = $("#ext").getBoundingClientRect();
  send("extMenu", { x: r.left, y: r.bottom, w: r.width });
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
  render(state);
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
$("#star").addEventListener("mousedown", (e) => e.preventDefault());
$("#star").addEventListener("click", (e) => {
  e.stopPropagation();
  send("bookmark");
});
// Clicking away from a site's request leaves it unanswered (a no, for this once).
document.addEventListener("mousedown", (e) => {
  const box = $("#ask");
  if (!box.hidden && !e.target.closest("#ask")) send("answer", { id: Number(box.dataset.sig), yes: null });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#dlMenu").hidden) dlMenu(false);
});
$("#q").addEventListener("blur", () => {
  if (state?.panel && !query) renderPanel();
});
$("#pretty").addEventListener("mousedown", (e) => {
  e.preventDefault();
  $("#url").focus();
});
$("#url").addEventListener("focus", () => setTimeout(() => $("#url").select(), 0));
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
$("#clearQ").addEventListener("click", (e) => {
  e.preventDefault();
  $("#q").value = "";
  query = "";
  $("#clearQ").hidden = true;
  renderPanel();
  $("#q").focus();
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
      $("#q").value = "";
      query = "";
      $("#clearQ").hidden = true;
      renderPanel();
      $("#q").blur();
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
    $("#panel").classList.remove("few");
    $("#q").focus();
  }
  if ((e.metaKey || e.ctrlKey) && e.key === "f") {
    e.preventDefault();
    $("#q").focus();
    $("#q").select();
  }
});
browser.on("state", render);
browser.on("focusAddress", () => {
  $("#url").focus();
  $("#url").select();
});
browser.on("openProfiles", () => sheet(true));
browser.on("panelLeaving", () => {
  pickMenu(false);
  profileMenu(false);
  $("#panel").classList.add("leaving");
});
const clearNotice = () => {
  clearTimeout(noticeTimer);
  noticeText = "";
  renderAsk(state?.panel ? null : state?.ask);
};
browser.on("notice", (text) => {
  if (!$("#sheet").hidden) return void ($("#notice").textContent = text);
  noticeText = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(clearNotice, 10000);
  renderAsk(state?.panel ? null : state?.ask);
});
send("ready");
