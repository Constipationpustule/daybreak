// The overview: every Desk as a card, with its filters, its search, and the sheet of profiles. It keeps what the user
// has filtered and typed to itself; the state of the browser comes in through `update`.
window.createBoard = function ({ $, send, t, calm, leave, easing: EXPO }) {
  const { X, PIN, BURST, el, img, host, cap, hue, txt, face, favicon, orderChildren, sameList, sameTab } = window.parts;
  const BADGE = { agent: t("agentInControl"), wait: t("needsYou"), user: t("youInControl"), done: t("done") };
  let state;
  let filter = "all", who = "all", query = "", searchOpen = false;

  // ---- Desks laid out like pins, each in the shortest column ----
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
    };
    const large = { transform: "none" };
    // Its corners are those of where it lands. Changing them on the way would paint the whole copy anew for every frame.
    const ofCard = `${12 / sx}px / ${12 / sy}px`, ofPage = state.strip.gutter ? "0 0 12px 12px" : "0px";
    copy.style.borderRadius = open ? ofPage : ofCard;
    const duration = open ? 230 : 320;
    copy.animate(open ? [small, large] : [large, small], {
      duration,
      easing: open ? "cubic-bezier(.3, .7, .15, 1)" : EXPO,
      fill: "forwards",
    });
    const fade = [{ opacity: 1 }, { opacity: 0 }];
    copy.querySelector(".mini").animate(
      fade,
      open
        ? { duration: 130, fill: "forwards" }
        : { duration: 180, direction: "reverse", delay: 80, fill: "backwards" },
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
    const sig = JSON.stringify(list.map((c) => [c.key, c.name, c.asks, c.status, c.url, c.fav]));
    const ul = box.querySelector("ul");
    if (ul.dataset.sig === sig) return;
    ul.dataset.sig = sig;
    ul.replaceChildren(...list.map((c) => {
      const li = el(
        "li",
        "",
        `<span class="fav"></span><span class="what"><b></b><span></span></span><button class="pill primary">${
          t(c.asks ? "answerBtn" : "open")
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
    txt(cb, c.state === "agent" || c.asks ? t("takeOver") : t("returnToAgent"));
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

  // ---- profiles ----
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

  // ---- what changed since the last state ----
  const sameProfile = (a, b) =>
    a.id === b.id && a.name === b.name && a.color === b.color &&
    a.private === b.private && a.spaces === b.spaces;
  const sameCard = (a, b) =>
    a.key === b.key && a.current === b.current && a.active === b.active &&
    a.pinned === b.pinned &&
    a.state === b.state && a.by === b.by && a.asks === b.asks && a.status === b.status &&
    a.name === b.name && a.tabCount === b.tabCount &&
    a.url === b.url && a.fav === b.fav && sameProfile(a.profile, b.profile) &&
    sameList(a.tabs, b.tabs, sameTab);
  function update(previous, s) {
    state = s;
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

  // ---- what the user presses and types ----
  $("#busy").querySelector(".ci").innerHTML = BURST;
  $("#busy").addEventListener("click", () => {
    filter = filter === "agent" ? "all" : "agent";
    renderPanel();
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
    if (e.target.closest(".menu")) return;
    pickMenu(false);
    profileMenu(false);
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
  browser.on("openProfiles", () => sheet(true));
  browser.on("panelLeaving", () => {
    cancelFlight?.();
    pickMenu(false);
    profileMenu(false);
    $("#panel").classList.add("leaving");
  });

  return {
    update,
    focusSearch,
    /** Says something in the sheet of profiles, if that is open. */
    tell(text) {
      if ($("#sheet").hidden) return false;
      $("#notice").textContent = text;
      return true;
    },
  };
};
