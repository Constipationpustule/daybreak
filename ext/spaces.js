// The Desk panel: every Desk as a small window. The service worker sends the list; clicks go back to it.
const $ = (s) => document.querySelector(s);
const send = (m) => chrome.runtime.sendMessage(m).catch(() => {});
const grid = $("#grid");
const cards = new Map();
$("#running svg").innerHTML = [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
  `<path d="M8 1.4v3" opacity="${(0.2 + i * 0.115).toFixed(2)}" transform="rotate(${i * 45} 8 8)"/>`
).join("");

function make(key, act) {
  const el = document.createElement("div");
  el.className = "card";
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.innerHTML = key === "add" ? `<div class="thumb"></div>` : `
    <div class="thumb">
      <div class="strip"><div class="tab"><img hidden alt=""><span></span></div><div class="new">+</div></div>
      <div class="bar"><span>‹</span><span>›</span><div class="url"></div></div>
      <div class="shot"><img hidden alt=""></div>
      ${typeof key === "number" ? `<div class="x" role="button" tabindex="0" title="Stop and close">×</div>` : ""}
    </div>
    <div class="meta"><span class="name"></span><span class="profile"></span></div>`;
  const go = (e) => {
    if (e.target.closest(".x")) {
      e.stopPropagation();
      send({ type: "close", id: key });
    } else act();
  };
  el.addEventListener("click", go);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      go(e);
    }
  });
  return el;
}
const img = (el, src) => {
  if (el.getAttribute("src") !== (src || null)) {
    if (src) el.src = src;
    else el.removeAttribute("src");
  }
  el.hidden = !src;
};
const host = (url) => {
  try {
    const u = new URL(url);
    return u.protocol.startsWith("http") ? u.host + (u.pathname === "/" ? "" : u.pathname) : url;
  } catch {
    return url || "";
  }
};

function fill(el, x) {
  el.classList.toggle("current", !!x.current);
  el.classList.toggle("agent", x.state === "agent");
  el.title = x.status || "";
  if (x.key === "add") {
    el.classList.add("add");
    el.setAttribute("aria-label", "New Desk");
    return;
  }
  img(el.querySelector(".tab img"), /^(https?|data):/.test(x.fav || "") ? x.fav : "");
  el.querySelector(".tab span").textContent = x.title || "New Tab";
  el.querySelector(".url").textContent = host(x.url);
  img(el.querySelector(".shot img"), x.shot);
  el.querySelector(".name").textContent = x.name;
  el.querySelector(".profile").textContent = x.profile || "";
}

function render(m) {
  const list = [
    { key: "home", name: "Desk", profile: "Personal", current: m.current === "home", ...(m.home || {}) },
    ...m.spaces.map((s) => ({ key: s.id, current: m.current === s.id, shot: s.thumb, ...s })),
    { key: "add" },
  ];
  const keys = new Set(list.map((x) => x.key));
  for (const [k, el] of cards) {
    if (!keys.has(k)) {
      el.remove();
      cards.delete(k);
    }
  }
  list.forEach((x, i) => {
    let el = cards.get(x.key);
    if (!el) {
      cards.set(
        x.key,
        el = make(
          x.key,
          () =>
            send(x.key === "home" ? { type: "home" } : x.key === "add" ? { type: "new" } : { type: "open", id: x.key }),
        ),
      );
    }
    if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] || null);
    fill(el, x);
  });
  $("#count").textContent = `${list.length - 1} space(s)`;
  const busy = m.spaces.filter((s) => s.state === "agent").length;
  $("#running").hidden = !busy;
  $("#running span").textContent = busy;
  const hint = $("#hint");
  hint.hidden = m.spaces.length > 0;
  if (!hint.hidden && !hint.firstChild) {
    hint.append(
      "No agent is working yet. Tell your agent to run ",
      Object.assign(document.createElement("code"), { textContent: m.hint }),
      " and it will open a Desk here.",
    );
  }
}

chrome.runtime.onMessage.addListener((m) => {
  if (m.type === "panelData") render(m);
});
send({ type: "panel" });
setInterval(() => {
  if (!document.hidden) send({ type: "panel" });
}, 2500);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) send({ type: "panel" });
});
