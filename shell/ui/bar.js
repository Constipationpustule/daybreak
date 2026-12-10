const t = I18N.make(new URLSearchParams(location.search).get("lang") || "en");
I18N.apply(t, document);
// The agent mark at work: a ring of dashes (ticking while it works) with a pointer coming out of it.
const ICON = `<svg viewBox="0 0 22 22">${
  [0, 45, 90, 180, 225, 270, 315].map((a, i) =>
    `<path class="d" style="--i:${i}" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`
  ).join("")
}<path d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
const $ = (id) => document.getElementById(id);
$("icon").innerHTML = ICON;
browser.on("state", ({ look, moved, still }) => {
  document.documentElement.classList.toggle("still", !!still);
  $("bar").dataset.moved = moved ? "1" : "";
  const on = look && look.state !== "done";
  $("bar").hidden = !on;
  if (!on) return;
  const agent = look.state === "agent";
  if ($("bar").dataset.state !== look.state) {
    $("bar").dataset.state = look.state;
    for (const id of ["who", "toggle"]) {
      const e = $(id);
      e.style.animation = "none";
      void e.offsetWidth;
      e.style.animation = "";
    }
  }
  $("bar").className = "bar " + look.state;
  $("name").textContent = look.name;
  $("name").title = look.name;
  $("who").textContent = agent
    ? t("agentInControl")
    : look.state === "wait"
    ? t("agentNeedsYouHere")
    : t("youInControl");
  $("toggle").textContent = agent ? t("takeOver") : t("returnToAgent");
  $("toggle").title = agent ? t("takeOverTip") : t("returnTip");
});
$("toggle").addEventListener("click", () => browser.send("toggle"));
$("stop").addEventListener("click", () => browser.send("stop"));
// The bar goes where it is dragged (by its grip) and stays there; the main process moves it.
const grip = $("grip");
let from = null;
const delta = (e, more) => browser.send("barDrag", { dx: e.screenX - from.x, dy: e.screenY - from.y, ...more });
grip.addEventListener("pointerdown", (e) => {
  if (e.button) return;
  from = { x: e.screenX, y: e.screenY };
  grip.setPointerCapture(e.pointerId);
  document.body.classList.add("moving");
  browser.send("barDrag", { start: true });
});
grip.addEventListener("pointermove", (e) => {
  if (from) delta(e);
});
const drop = (e) => {
  if (!from) return;
  delta(e, { end: true });
  from = null;
  document.body.classList.remove("moving");
};
grip.addEventListener("pointerup", drop);
grip.addEventListener("pointercancel", drop);
grip.addEventListener("dblclick", () => browser.send("barDrag", { reset: true }));
browser.send("ready");
