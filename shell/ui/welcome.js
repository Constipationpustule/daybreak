// Shown once after `daybreak install`, and again from Settings: the blind goes up, the browser's things move in, a page is
// taken over and handed back, and one sentence is taken along. One thing at a time, and one button that says what it does.
const { data, t, locale } = I18N.begin("welcome");
const say = (en, cn) => (locale === "zh-CN" ? cn : en);
const byId = (id) => document.getElementById(id);
const calm = !!data.still || matchMedia("(prefers-reduced-motion: reduce)").matches;

/** An element with a class, holding text or other elements. */
function el(tag, className, ...inside) {
  const made = document.createElement(tag);
  made.className = className;
  made.append(...inside);
  return made;
}
const html = (className, markup) => {
  const made = el("div", className);
  made.innerHTML = markup;
  return made;
};
/** Chinese has no spaces to break at, so a line ends after a comma or a full stop rather than within a word. */
const byClause = (markup) => markup.replace(/[^\s，。<>][^，。<>]*[，。]/g, '<span class="clause">$&</span>');
const TICK = `<svg viewBox="0 0 16 16" class="tick"><path d="M3.6 8.4 6.7 11.4 12.4 5" /></svg>`;

// ---- the opening: the blind of the app's icon, and the name rising out of the clouds like the sun -------------------
const SLATS = 6, PULL = 36;
byId("blind").innerHTML = Array.from(
  { length: SLATS },
  (_, i) =>
    `<div class="slat" style="--i:${i}">${i === SLATS - 1 ? '<button id="cord" class="cord"></button>' : ""}</div>`,
).join("");
byId("rise").style.setProperty("--clear", `url(${CLEAR_OF_CLOUDS})`);
const cord = byId("cord");
cord.setAttribute("aria-label", say("Raise the blind", "拉开百叶窗"));
let raised = false;
function raise() {
  raised = true;
  document.body.classList.add("raised");
  cord.inert = true;
  show();
}
// The pull can be clicked, or drawn down and let go.
let held = null;
const draw = (far) => cord.style.setProperty("--far", `${far}px`);
cord.addEventListener("pointerdown", (e) => {
  held = e.clientY;
  cord.setPointerCapture(e.pointerId);
});
cord.addEventListener("pointermove", (e) => {
  if (held !== null) draw(Math.min(Math.max(e.clientY - held, 0), PULL));
});
for (const end of ["pointerup", "pointercancel"]) {
  cord.addEventListener(end, () => {
    held = null;
    draw(0);
  });
}
cord.addEventListener("click", raise);
const opening = {
  name: "open",
  title: () =>
    `<span class="before">${say("Pull the blind,<br>and let the day in.", "拉一下，<br>天就亮了。")}</span>
    <span class="after">${say("Done before daybreak.", "天亮之前，都办好了。")}</span>`,
  text: () => "",
  go: () => raised ? [say("Step outside", "出发"), forward] : [say("Raise the blind", "拉开百叶窗"), raise],
};

// ---- moving in from another browser; the browser itself does the work (settings.cjs) --------------------------------
const WHAT = ["cookies", "bookmarks", "history", "extensions"];
const NAMES = { cookies: "iCookies", bookmarks: "iBookmarks", history: "iHistory", extensions: "iExtensions" };
const move = { found: [], locked: [], from: null, what: new Set(WHAT), step: "pick", got: null };
const moveArt = el("div", "glass move");
async function lookForBrowsers() {
  const { imports, importsBlocked } = await intro.browsers();
  move.found = imports;
  move.locked = importsBlocked;
  move.from = imports[0]?.id;
  if (move.step === "locked") move.step = "pick";
  if (!imports.length && importsBlocked.length) move.step = "locked";
}
async function bring() {
  move.step = "busy";
  show();
  try {
    move.got = await intro.bring(move.from, Object.fromEntries(WHAT.map((what) => [what, move.what.has(what)])));
    move.step = "done";
  } catch {
    move.step = "failed";
  }
  show();
}
const WINDOW =
  `<svg viewBox="0 0 20 20"><rect x="2.5" y="3.5" width="15" height="13" rx="3.2" /><path d="M2.5 8h15" /></svg>`;
const icons = {};
/** A browser with its own icon, or a plain window while the system has none to give. */
function browserRow(tag, browser, note) {
  const icon = el("i", "");
  icon.innerHTML = WINDOW;
  (icons[browser] ??= intro.icon(browser)).then((src) => {
    if (!src) return;
    const picture = new Image();
    picture.src = src;
    picture.alt = "";
    icon.replaceChildren(picture);
  });
  return el(
    tag,
    "row",
    icon,
    el("span", "", el("b", "", browser), ...(note === browser ? [] : [el("small", "", note)])),
  );
}
function drawPicks() {
  const rows = move.found.map(({ id, browser, name, email }) => {
    const row = browserRow("button", browser, email || name);
    row.insertAdjacentHTML("beforeend", TICK);
    row.setAttribute("aria-pressed", id === move.from);
    row.addEventListener("click", () => {
      move.from = id;
      for (const one of rows) one.setAttribute("aria-pressed", one === row);
    });
    return row;
  });
  const chips = WHAT.map((what) => {
    const chip = el("button", "chip");
    chip.innerHTML = TICK + t(NAMES[what]);
    chip.setAttribute("aria-pressed", move.what.has(what));
    chip.addEventListener("click", () => {
      if (!move.what.delete(what)) move.what.add(what);
      chip.setAttribute("aria-pressed", move.what.has(what));
      byId("next").disabled = !move.what.size;
    });
    return chip;
  });
  const note = move.step === "failed" ? say("That did not work. Please try again.", "没有搬成，可以再试一次。") : say(
    "For the logins, macOS asks you to allow it once. Saved passwords are never read.",
    "带上登录状态时，macOS 会请你允许一次。保存的密码不会读取。",
  );
  return [el("div", "rows", ...rows), el("div", "chips", ...chips), el("p", "note", note)];
}
function drawGot({ noKey, ...got }) {
  const figure = (what) => what === "cookies" ? (noKey ? "–" : TICK) : got[what].toLocaleString(locale);
  const figures = WHAT.filter((what) => move.what.has(what))
    .map((what, i) => `<div style="--i:${i}"><b>${figure(what)}</b><span>${t(NAMES[what])}</span></div>`);
  return [html("got", figures.join("")), ...(noKey ? [el("p", "note", t("sImportNoKey"))] : [])];
}
function pickAgain() {
  move.step = "pick";
  show();
}
function drawMove() {
  moveArt.dataset.step = move.step;
  moveArt.inert = move.step === "busy";
  const locked = () => move.locked.map((browser) => browserRow("div", browser, say("Not readable yet", "暂时读不到")));
  moveArt.replaceChildren(
    ...(move.step === "done" ? drawGot(move.got) : move.step === "locked" ? locked() : drawPicks()),
  );
}
const moving = {
  name: "move",
  title: () =>
    move.step === "done" ? say("All moved in", "搬好了") : say("Bring your<br>things along", "先把东西<br>搬过来"),
  text: () => {
    if (move.step === "done") {
      return say(
        "Your other browser is just as it was, and ready whenever you want it.",
        "原来的浏览器还是老样子，想用随时能用。",
      );
    }
    if (move.step === "locked") {
      const names = move.locked.join(say(", ", "、"));
      return say(
        `macOS keeps the data of ${names} from DayBreak. Turn DayBreak on under Full Disk Access, and come back.`,
        `macOS 还不让 DayBreak 读取 ${names} 的数据。在「完全磁盘访问权限」里打开 DayBreak，再回到这里。`,
      );
    }
    return say(
      "Bookmarks, history, extensions and logins, all in one go. They are copied, so your other browser stays as it is.",
      "书签、历史、扩展和登录状态，一次带上。<br>只是复制一份，原来的浏览器不会变。",
    );
  },
  art: moveArt,
  draw: drawMove,
  go: () => {
    if (move.step === "locked") return [t("sImportGrant"), () => intro.openDiskAccess()];
    if (move.step === "busy") return [say("Moving…", "正在搬…"), null];
    if (move.step === "done") return [say("Next", "下一步"), forward];
    return [say("Move in", "搬过来"), bring];
  },
  later: () => {
    if (move.step === "done") return move.got.noKey ? [say("Try again", "再试一次"), pickAgain] : null;
    return [move.step === "busy" ? say("Look around meanwhile", "边搬边看") : say("Not now", "先不搬"), forward];
  },
};
// Back from the system's settings, the browsers may be readable.
addEventListener("focus", async () => {
  if (move.step !== "locked") return;
  await lookForBrowsers();
  show();
});

// ---- the agent at work: the control bar waits, you take over, and it goes on where you leave it ----------------------
const BURST = `<svg viewBox="0 0 22 22" class="burst">${
  [0, 45, 90, 180, 225, 270, 315].map((a, i) =>
    `<path class="d" style="--i:${i}" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`
  ).join("")
}<path class="p" d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z"/></svg>`;
const desk = (kind, name, state) =>
  `<div class="win ${kind}"><header><u></u><b>${name}</b><em>${state}</em></header></div>`;
const booking = [
  [say("Date", "日期"), say("Sat, Jan 16", "1 月 16 日，周六")],
  [say("Sunrise", "日出"), "06:52"],
  [say("Seats", "人数"), say("2", "2 位")],
];
const deskArt = html(
  "desks",
  desk("done", say("This month’s shows", "查本月的展览"), t("done")) +
    desk("agent", say("Find sunrise photos", "找几张日出的照片"), BURST + t("agentInControl")) +
    `<div class="win front"><header><i></i><i></i><i></i><span>deck.example</span></header><div class="page"><div class="card">
      <h3></h3><p>${say("Cloud Deck, open air", "观云台 · 露天座位")}</p>
      <dl>${booking.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl>
      <button id="confirm"></button></div>
      <div id="bar">${BURST}<div><b>${
      say("Book Saturday’s sunrise", "订周六看日出的位子")
    }</b><span id="who"></span></div>
      <button id="toggle"></button><i>${t("stop")}</i></div></div></div>`,
);
const part = (id) => deskArt.querySelector("#" + id);
let booked = false;
function control(who) {
  deskArt.dataset.who = who;
  part("who").textContent = t({ wait: "agentNeedsYouHere", user: "youInControl", agent: "agentInControl" }[who]);
  part("toggle").textContent = who === "user" ? t("returnToAgent") : t("takeOver");
  part("confirm").textContent = booked ? say("Booked", "已订好") : say("Confirm", "确认预订");
  part("confirm").disabled = booked || who !== "user";
  deskArt.querySelector("h3").textContent = booked
    ? say("See you Saturday", "周六见")
    : say("Sunrise, Saturday", "周六，看日出");
}
part("toggle").addEventListener("click", () => {
  const back = deskArt.dataset.who === "user";
  control(!back ? "user" : booked ? "agent" : "wait");
});
part("confirm").addEventListener("click", () => {
  booked = true;
  control("user");
  part("toggle").focus();
});
control("wait");
const working = {
  name: "desk",
  title: () => say("Let your agent<br>do the browsing", "上网的事，<br>交给 Agent"),
  text: () =>
    say(
      "It works in Desks of its own, several at once, on the sites you are signed in to. When it needs you, it stops and waits.",
      "它在自己的工作台里办，几件事一起，<br>用的是你登录好的网站。要你拿主意时，它会停下来等你。",
    ),
  hint: say(
    "Try it: take over, confirm, hand it back. <kbd>⌥S</kbd> shows every Desk.",
    "试一次：接管，确认，再交还。按&nbsp;<kbd>⌥S</kbd> 看全部工作台。",
  ),
  art: deskArt,
  go: () => [say("Next", "下一步"), forward],
};

// ---- what it can use, and what stays behind the blind ----------------------------------------------------------------
const lines = (list, className) =>
  list.map((line, i) => `<div class="${className}" style="--i:${i}">${line}</div>`).join("");
const limits = {
  name: "limits",
  title: () => say("Your accounts<br>stay yours", "账号，<br>始终是你的"),
  text: () =>
    say(
      "Agents do not hide from websites or get round their checks. Profiles keep work and personal sign-ins apart.",
      "它不会对网站隐藏自动化痕迹，也不会绕过验证。<br>工作和个人的登录，可以用 Profile 分开。",
    ),
  art: html(
    "glass shade",
    `<div class="drawn"><div class="slat rail" style="--i:0">${say("Out of its reach", "它碰不到")}</div>${
      lines(
        [
          say("Cookies and saved logins", "Cookie 和保存的登录数据"),
          say("Your own tabs, other Desks and profiles", "你的标签页、别的工作台和 Profile"),
          say("Files on your Mac", "这台 Mac 上的文件"),
        ],
        "slat",
      )
    }<span class="cord"></span></div><h3>${say("It can use", "它能用")}</h3>${
      lines([
        say("Pages in its own Desk", "自己工作台里的网页"),
        say("Your sign-ins, on those pages", "这些网页上的登录状态"),
        say("Downloads and screenshots", "下载和截图"),
      ], "line")
    }`,
  ),
  go: () => [say("Next", "下一步"), forward],
};

// ---- a sentence to take along ----------------------------------------------------------------------------------------
const ERRANDS = [
  say(
    "Use daybreak to compare Friday’s trains to Boston and pick three good ones for me.",
    "用 daybreak 比一比这周五去上海的高铁，挑三班合适的给我。",
  ),
  say(
    "Use daybreak to find three well-rated ramen places in Boston and list what a bowl costs.",
    "用 daybreak 找三家上海评分高的面馆，把人均也列出来。",
  ),
  say(
    "Use daybreak to read five recent articles on sleep and sum up each in two lines.",
    "用 daybreak 看五篇最近讲睡眠的文章，每篇用两句话说清楚。",
  ),
];
let taken = 0;
const errands = ERRANDS.map((errand, i) => {
  const row = el("button", "errand");
  row.innerHTML = `<span>${byClause(errand)}</span>${TICK}`;
  row.addEventListener("click", () => take(i));
  return row;
});
function take(i) {
  taken = i;
  errands.forEach((row, n) => row.setAttribute("aria-pressed", n === i));
}
take(0);
async function copyAndLeave() {
  try {
    await navigator.clipboard.writeText(ERRANDS[taken]);
  } catch {
    getSelection().selectAllChildren(errands[taken].firstChild);
    document.execCommand("copy");
    getSelection().empty();
  }
  byId("next").textContent = say("Copied", "已复制");
  leave();
}
const asking = {
  name: "ask",
  title: () => say("Pick one<br>to start with", "挑一件，<br>交给它"),
  text: () =>
    say(
      "Copy it, and say it to your agent.",
      "复制这句话，对你的 Agent 说就行。",
    ),
  hint: data.skillInstalled ? "" : say(
    "Give your agent the guide first: <code>daybreak skill</code>",
    "先把使用说明交给你的 Agent：<code>daybreak skill</code>",
  ),
  art: el("div", "errands", ...errands),
  go: () => [say("Copy and start browsing", "复制，开始使用"), copyAndLeave],
  later: () => [say("Just start", "直接开始"), leave],
};

// ---- moving about ----------------------------------------------------------------------------------------------------
let acts = [], at = 0;
function build() {
  acts = [opening, ...(move.found.length || move.locked.length ? [moving] : []), working, limits, asking];
  for (const [n, act] of acts.entries()) {
    act.words = html("words", `<h1></h1><p></p>${act.hint ? `<p class="hint">${byClause(act.hint)}</p>` : ""}`);
    act.section = el("section", act.name, act.words, ...(act.art ? [act.art] : []));
    byId("stage").append(act.section);
    const dot = el("button", "");
    dot.setAttribute("aria-label", `${n + 1} / ${acts.length}`);
    dot.addEventListener("click", () => go(n));
    byId("dots").append(dot);
  }
}
/** Words that stay the same are left alone, as they may be on their way in or out. */
function write(where, markup) {
  if (where.written === markup) return;
  where.written = where.innerHTML = markup;
}
/** Draws the act on stage as things stand now, and the button that goes with it. */
function show() {
  const act = acts[at];
  document.body.dataset.act = act.name; // the light outside follows it
  write(act.words.querySelector("h1"), act.title());
  write(act.words.querySelector("p"), byClause(act.text()));
  act.draw?.();
  acts.forEach(({ section }, i) => {
    section.classList.toggle("on", i === at);
    section.classList.toggle("past", i < at);
    section.inert = i !== at;
    byId("dots").children[i].setAttribute("aria-current", i === at ? "step" : "false");
  });
  const [label, todo] = act.go(), later = act.later?.();
  byId("next").textContent = label;
  byId("next").disabled = !todo;
  byId("next").classList.toggle("busy", !todo);
  byId("later").textContent = later?.[0] ?? "";
  byId("later").hidden = !later;
  byId("back").inert = at === 0;
  byId("skip").hidden = at === acts.length - 1;
}
function go(n) {
  at = Math.max(0, Math.min(acts.length - 1, n));
  if (at && !raised) raise();
  if (at === acts.length - 1) glass ??= mist();
  show();
}
const forward = () => go(at + 1);
byId("next").addEventListener("click", () => acts[at].go()[1]());
byId("later").addEventListener("click", () => acts[at].later()[1]());
byId("back").setAttribute("aria-label", say("Back", "上一步"));
byId("back").addEventListener("click", () => go(at - 1));
byId("skip").textContent = say("Skip", "跳过");
byId("skip").addEventListener("click", () => go(acts.length - 1));
addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight") raised ? forward() : raise();
  else if (e.key === "ArrowLeft") go(at - 1);
  else if (e.key === "Enter" && e.target === document.body) byId("next").click();
});

/** Behind the last act the glass gets ready to mist over: the start page has the same misted glass before it. */
let glass;
async function mist() {
  const theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const picture = new Image();
  picture.src = SMALL_SKIES[theme === "dark" ? "morning-dark" : "morning"];
  await picture.decode();
  createDew(document.querySelector("canvas"), { still: calm }).show(picture, MISTED[theme]);
}
function leave() {
  if (document.body.classList.contains("leaving")) return;
  document.body.classList.add("leaving");
  const page = intro.startPage();
  setTimeout(async () => location.replace(await page), calm ? 0 : 700);
}

lookForBrowsers().then(() => {
  build();
  go(0);
});
