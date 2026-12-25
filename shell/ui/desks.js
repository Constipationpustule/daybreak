// The Desk menu's page: a row for each Desk, those that need the user first. The main process says what to show and
// makes the view as tall as the menu turns out.
const { X, PIN, BURST, el, img, host, cap, txt, face, tabIcon, orderChildren } = window.parts;
const t = I18N.make(I18N.pick(new URLSearchParams(location.search).get("lang") || "en"));
I18N.apply(t, document);
const menu = document.getElementById("desks");
const list = document.getElementById("list");
const send = (name, arg) => browser.send(name, arg);
const GROUPS = { wait: t("needsYou"), agent: t("working"), done: t("done"), own: t("ownDesks") };
const groupOf = ({ state, by }) =>
  state === "wait" || state === "agent" ? state : state === "done" && by === "agent" ? "done" : "own";
const rows = new Map(), heads = new Map();
/** A Desk's picture comes only when it has changed, also while its row is not on show. */
const shots = new Map();

function makeHead(group) {
  const head = el("h2", group, "<span></span><b></b>");
  head.firstChild.textContent = GROUPS[group];
  if (group === "done") {
    const clean = el("button");
    clean.textContent = t("cleanUp");
    clean.title = t("cleanUpTip");
    clean.addEventListener("click", () => send("cleanUp"));
    head.append(clean);
  }
  return head;
}

function makeRow(key) {
  const row = el(
    "div",
    "desk",
    `<span class="look"><img alt="" hidden><span class="fav"></span><i class="doing">${BURST}</i></span>
    <span class="what"><b></b><small></small></span>
    <i class="avatar"></i>
    <span class="tools"><button class="act pin" aria-label="${t("keepSpace")}">${PIN}</button>
      <button class="act close" title="${t("stopClose")}" aria-label="${t("stopClose")}">${X}</button></span>`,
  );
  row.tabIndex = 0;
  row.setAttribute("role", "menuitem");
  row.addEventListener("click", () => send("openSpace", key));
  row.querySelector(".pin").addEventListener("click", (e) => {
    e.stopPropagation();
    send("pin", key);
  });
  const close = row.querySelector(".close");
  close.addEventListener("click", (e) => {
    e.stopPropagation();
    // An agent at work is stopped only by a second press.
    if (!row.classList.contains("agent") || row.classList.contains("sure")) return send("closeSpace", key);
    row.classList.add("sure");
    close.textContent = t("stopClose");
    setTimeout(() => {
      row.classList.remove("sure");
      close.innerHTML = X;
    }, 3000);
  });
  return row;
}

function paintRow(row, desk, manyProfiles) {
  for (const group of Object.keys(GROUPS)) row.classList.toggle(group, groupOf(desk) === group);
  row.classList.toggle("current", desk.current);
  row.classList.toggle("private", desk.profile.private);
  row.classList.toggle("home", desk.key === 0);
  if (desk.current) row.setAttribute("aria-current", "true");
  else row.removeAttribute("aria-current");
  const shot = row.querySelector("img"), icon = row.querySelector(".fav");
  img(shot, shots.get(desk.key));
  icon.hidden = !shot.hidden || desk.profile.private;
  if (!icon.hidden) tabIcon(icon, desk.url, desk.fav);
  txt(row.querySelector("b"), desk.name);
  const count = desk.tabCount ?? desk.tabs.length;
  const site = [host(desk.url), count > 1 || !desk.url ? t("tabsN", count) : ""].filter(Boolean).join(" · ");
  const said = {
    wait: desk.status || t("agentNeedsYouHere"),
    agent: desk.status || t("agentInControl"),
    user: t("youInControl"),
  };
  txt(row.querySelector("small"), said[desk.state] || site);
  const avatar = row.querySelector(".avatar");
  avatar.hidden = !manyProfiles || desk.profile.private;
  face(avatar, desk.profile);
  const pin = row.querySelector(".pin");
  pin.setAttribute("aria-pressed", desk.pinned);
  pin.title = desk.pinned ? t("keptTip") : t("keepSpace");
}

let tall;
browser.on("state", ({ mode, room, beside, desks, manyProfiles, still }) => {
  document.documentElement.classList.toggle("still", !!still);
  menu.hidden = !mode;
  tall = mode && tall;
  if (!mode) return;
  document.body.classList.toggle("beside", beside);
  menu.classList.toggle("call", mode === "call");
  menu.style.maxHeight = room + "px";
  const shown = mode === "call" ? desks.filter((desk) => desk.state === "wait" && !desk.current) : desks;
  const keys = new Set(desks.map((desk) => desk.key));
  for (const { key, shot } of desks) if (shot !== undefined) shots.set(key, shot);
  for (const key of shots.keys()) {
    if (keys.has(key)) continue;
    shots.delete(key);
    rows.delete(key);
  }
  const parts = Object.keys(GROUPS).flatMap((group) => {
    const own = shown.filter((desk) => groupOf(desk) === group);
    if (!own.length) return [];
    if (!heads.has(group)) heads.set(group, makeHead(group));
    txt(heads.get(group).querySelector("b"), group === "own" ? "" : cap(own.length));
    return [
      heads.get(group),
      ...own.map((desk) => {
        if (!rows.has(desk.key)) rows.set(desk.key, makeRow(desk.key));
        paintRow(rows.get(desk.key), desk, manyProfiles);
        return rows.get(desk.key);
      }),
    ];
  });
  for (const e of [...list.children]) if (!parts.includes(e)) e.remove();
  orderChildren(list, parts);
  if (menu.offsetHeight !== tall) {
    tall = menu.offsetHeight;
    send("menuSize", tall);
  }
});

document.getElementById("new").addEventListener("click", () => {
  send("newSpace");
  send("menuClose");
});
document.getElementById("all").addEventListener("click", () => send("togglePanel"));
document.documentElement.addEventListener("pointerenter", () => send("menuInside", true));
document.documentElement.addEventListener("pointerleave", () => send("menuInside", false));
addEventListener("focus", () => list.querySelector(".desk")?.focus());
addEventListener("keydown", (e) => {
  if (e.key === "Escape") return send("menuClose");
  const at = document.activeElement;
  if (e.target === at && at.matches(".desk") && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    return at.click();
  }
  const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!by) return;
  e.preventDefault();
  const stops = [...menu.querySelectorAll(".desk, #foot button")];
  stops.at((stops.indexOf(at) + by) % stops.length).focus();
});
send("menuReady");
