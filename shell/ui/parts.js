// The small pieces our own pages are built from: icons, faces, and ways to write to the page only what changed.
window.parts = (() => {
  const X = `<svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2 2 8"/></svg>`;
  const PIN =
    `<svg viewBox="0 0 20 20"><path d="M7.5 3.5h5l-.75 4.25L14.5 10.5v1.25h-9V10.5l2.75-2.75zM10 11.75v4.75"/></svg>`;
  // The agent mark (as in the app icon): a pointer with a ring of dashes round its tip.
  const BURST = `<svg viewBox="0 0 22 22" class="burst">${
    [0, 45, 90, 180, 225, 270, 315].map((a) => `<path class="d" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`)
      .join("")
  }<path class="p" d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z"/></svg>`;
  const el = (tag, cls, html) => {
    const e = document.createElement(tag);
    // Left to itself a button submits the form around it: in the address bar, that loads the page again.
    if (tag === "button") e.type = "button";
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
  const face = (e, p) => {
    const k = p.name + p.color + !!p.private;
    if (e.dataset.face === k) return;
    e.dataset.face = k;
    e.classList.toggle("incognito", !!p.private);
    e.textContent = p.private ? "" : (p.name.trim()[0] || "?").toUpperCase();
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
  /** A tab's icon. Our own pages belong to no site, so they carry the agent mark. */
  function tabIcon(box, url, fav) {
    favicon(box, url, fav);
    const blank = box.querySelector(".dot.plain");
    if (blank && !blank.firstChild) blank.innerHTML = BURST;
  }
  /** Leave unchanged nodes in place. Re-appending a focused card on every refresh would drop keyboard focus. */
  function orderChildren(box, items) {
    let next = box.firstElementChild;
    for (const item of items) {
      while (next?.classList.contains("leaving")) next = next.nextElementSibling;
      if (item === next) next = next.nextElementSibling;
      else if (item.parentElement === box) box.moveBefore(item, next);
      else box.insertBefore(item, next);
    }
  }

  // A navigation or download update does not invalidate every tab, nor should a new thumbnail reflow the grid.
  const sameList = (a, b, same) => a.length === b.length && a.every((item, i) => same(item, b[i]));
  const sameTab = (a, b) =>
    a.id === b.id && a.url === b.url && a.title === b.title && a.fav === b.fav &&
    a.loading === b.loading && a.sound === b.sound;

  return {
    X,
    PIN,
    BURST,
    el,
    img,
    host,
    cap,
    hue,
    txt,
    face,
    favicon,
    tabIcon,
    orderChildren,
    sameList,
    sameTab,
  };
})();
