const { X, el } = window.parts;
const t = I18N.make(new URLSearchParams(location.search).get("lang") || "en");
I18N.apply(t, document);
// The agent mark at work: a ring of dashes (ticking while it works) with a pointer coming out of it.
const ICON = `<svg viewBox="0 0 22 22">${
  [0, 45, 90, 180, 225, 270, 315].map((a, i) =>
    `<path class="d" style="--i:${i}" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`
  ).join("")
}<path d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>`;
const $ = (id) => document.getElementById(id);
/** Where in its view the bar stands, for the glass under it. */
function tellPlace() {
  const { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height } = $("bar");
  if (width) browser.send("barPill", { x, y, width, height, radius: Math.min(26, height / 2) });
}
$("icon").innerHTML = ICON;
let control;

/** The ways to answer: one press on a choice, several choices or a line of text and then Send. */
function answerForm({ options, multiSelect }, reply) {
  const form = el("form");
  const send = Object.assign(el("button", "send"), { type: "submit", textContent: t("sendAnswer"), disabled: true });
  if (!options.length) {
    const field = Object.assign(el("input"), { placeholder: t("answerPh"), maxLength: 4000 });
    field.setAttribute("aria-label", t("answerPh"));
    field.addEventListener("input", () => send.disabled = !field.value.trim());
    form.addEventListener("submit", () => reply(field.value.trim()));
    form.append(field, send);
    return form;
  }
  const picked = new Set();
  const choices = el("div", "choices");
  choices.append(...options.map((option) => {
    const choice = Object.assign(el("button", "choice"), { textContent: option });
    if (multiSelect) choice.setAttribute("aria-pressed", "false");
    choice.addEventListener("click", () => {
      if (!multiSelect) return reply(option);
      if (!picked.delete(option)) picked.add(option);
      choice.setAttribute("aria-pressed", picked.has(option));
      send.disabled = !picked.size;
    });
    return choice;
  }));
  form.append(choices);
  if (multiSelect) {
    form.addEventListener("submit", () => reply(options.filter((option) => picked.has(option))));
    form.append(send);
  }
  return form;
}
/** What the agent says above the controls: its question, or what it handed the page over for. */
function renderSaid({ id, question, reason }) {
  const words = el("p");
  words.textContent = question?.question ?? reason ?? "";
  $("said").hidden = !words.textContent;
  $("said").replaceChildren(words);
  if (!question) return;
  const reply = (answer) => browser.send("reply", { id, question: question.id, answer });
  const dismiss = Object.assign(el("button", "dismiss", X), { title: t("dismissTip") });
  dismiss.setAttribute("aria-label", t("dismissTip"));
  dismiss.addEventListener("click", () => reply());
  const form = answerForm(question, reply);
  form.addEventListener("submit", (e) => e.preventDefault());
  $("said").append(dismiss, form);
}

const shows = ({ id, state, name, question, reason }) => JSON.stringify([id, state, name, question?.id, reason]);
browser.on("state", ({ look, moved, still }) => {
  document.documentElement.classList.toggle("still", !!still);
  $("bar").dataset.moved = moved ? "1" : "";
  if (!look) {
    control = null;
    $("bar").hidden = true;
    return;
  }
  if (control && shows(control) === shows(look)) return;
  control = look;
  $("bar").hidden = false;
  // An agent that asks has not let go of the page.
  const agent = look.state === "agent" || !!look.question;
  $("bar").className = "bar " + look.state;
  $("name").textContent = look.name;
  $("name").title = look.name;
  // A new line each time, so who has control is said anew at every handoff.
  const who = document.createElement("span");
  who.textContent = look.question
    ? t("agentAsks")
    : { agent: t("agentInControl"), wait: t("agentNeedsYouHere"), user: t("youInControl") }[look.state];
  $("who").replaceChildren(who);
  $("toggle").textContent = agent ? t("takeOver") : t("returnToAgent");
  $("toggle").title = agent ? t("takeOverTip") : t("returnTip");
  renderSaid(look);
  tellPlace();
});
$("toggle").addEventListener("click", () => {
  if (control) browser.send("toggle", { id: control.id, state: control.state });
});
$("stop").addEventListener("click", () => {
  if (control) browser.send("stop", control.id);
});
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
addEventListener("resize", tellPlace);
browser.send("ready");
