// Shown once after `daybreak install`, and again from Settings: five short acts between the first light and the morning.
// One thing at a time, and most of them are done by hand: the blind goes up, the mist is wiped off, a page is taken over, a task is picked.
const { data, t, locale } = I18N.begin("welcome");
const say = (en, cn) => (locale === "zh-CN" ? cn : en);
const byId = (id) => document.getElementById(id);
const calm = !!data.still || matchMedia("(prefers-reduced-motion: reduce)").matches;

const BURST = `<svg viewBox="0 0 22 22" class="burst">${
  [0, 45, 90, 180, 225, 270, 315].map((a, i) =>
    `<path class="d" style="--i:${i}" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`
  ).join("")
}<path class="p" d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z"/></svg>`;
const win = (kind, title, body) =>
  `<div class="win ${kind}"><header><i></i><i></i><i></i><span>${title}</span></header>${body}</div>`;
const rows = (list) =>
  `<ul class="rows">${list.map(([a, b], i) => `<li style="--i:${i}"><span>${a}</span><b>${b}</b></li>`).join("")}</ul>`;
const field = (name, value) => `<label>${name}<span>${value}</span></label>`;
const panel = (kind, title, lines) =>
  `<div class="panel ${kind}"><h3>${title}</h3>${lines.map((line) => `<p>${line}</p>`).join("")}</div>`;

const TASKS = win(
  "agent",
  say("Compare trains", "比较高铁班次"),
  rows([
    ["07:40", say("$49", "¥553")],
    ["09:15", say("$62", "¥626")],
    ["13:20", say("$49", "¥553")],
    ["18:05", say("$57", "¥598")],
  ]) +
    `<em class="state">${BURST}${say("Working", "进行中")}</em>`,
) + win(
  "done",
  say("Download invoices", "下载发票"),
  rows([[say("September", "9 月"), "PDF"], [say("October", "10 月"), "PDF"], [say("November", "11 月"), "PDF"]]) +
    `<em class="state">${say("Done", "已完成")}</em>`,
) + win(
  "wait",
  say("Sign up for a talk", "报名讲座"),
  field(say("Name", "姓名"), say("Lin Xia", "林夏")) + field(say("Session", "场次"), say("Sat 14:00", "周六 14:00")) +
    `<em class="state">${t("needsYou")}</em>`,
);
const CONTROL = `<div class="win"><header><i></i><i></i><i></i><span id="page"></span></header><div id="code"><h3>${
  say("Enter the code we sent you", "输入收到的验证码")
}</h3><div class="code">${"<i></i>".repeat(6)}</div></div><div id="order">${
  rows([
    [say("Status", "状态"), say("On its way", "运送中")],
    [say("Arrives", "预计送达"), say("Saturday", "周六")],
    [say("Parcel", "包裹"), say("1 of 1", "共 1 件")],
  ])
}</div></div><div id="bar">${BURST}<div><b>${
  say("Check my order", "查一下订单")
}</b><span id="who"></span></div><button id="toggle"></button><i>${t("stop")}</i></div>`;
const LIMITS = panel("", say("It can use", "它能用"), [
  say("Pages in its own Desk", "自己工作台里的网页"),
  say("Your sign-ins, on those pages", "这些网页上的登录状态"),
  say("Downloads and screenshots", "下载和截图"),
]) + panel("shut", say("It cannot reach", "它碰不到"), [
  say("Cookies and saved logins", "Cookie 和保存的登录数据"),
  say("Your own tabs, other Desks and profiles", "你的标签页、别的工作台和 Profile"),
  say("Files on your Mac", "这台 Mac 上的文件"),
]);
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
const ERRAND_LIST = `<div class="errands">${
  ERRANDS.map((errand) => `<button class="errand"><q>${errand}</q><em>${say("Copy", "复制")}</em></button>`).join("")
}</div><p class="foot">${
  data.skillInstalled
    ? say("The guide for agents is already installed.", "给 Agent 看的使用说明已经装好。")
    : say("Give your agent the guide with ", "把使用说明交给你的 Agent：") + "<code>daybreak skill</code>"
}<br>${
  say(
    "Bookmarks and sign-ins from Chrome and others can move in too, from Settings (⌘,).",
    "Chrome 等浏览器里的书签和登录，可以在设置（⌘,）里搬过来。",
  )
}</p>`;

const ACTS = [
  {
    title: "DayBreak",
    text: say("Done before daybreak.", "天亮之前，都办好了。"),
    more: calm
      ? ""
      : `<p id="hint" class="a" style="--i:9">${say("Move the pointer to wipe the glass", "动一动指针，擦开雾气")}</p>`,
    go: say("Step outside", "出发"),
  },
  {
    title: say("Hand the browsing to your agent", "上网的事，交给 Agent"),
    text: say(
      "Several tasks at once, on the sites you are signed in to. It stays in the background and off your tabs. Press ⌥S to look in.",
      "用你登录好的网站，几件事同时办。<br>它待在后台，不动你的标签页。想看进度，按 ⌥S。",
    ),
    art: ["tasks", TASKS],
  },
  {
    title: say("Step in whenever you want", "随时可以接手"),
    text: say(
      "At a sign-in or a code it stops and waits for you.<br>Try it: take over, then hand the page back.",
      "碰到登录或验证码，它会停下等你。<br>试一次：先接管，再交还。",
    ),
    art: ["control", CONTROL],
  },
  {
    title: say("Your accounts stay yours", "账号始终是你的"),
    text: say(
      "Profiles keep work and personal sign-ins apart.<br>Agents do not hide from websites or get round their checks.",
      "工作和个人的登录，可以用 Profile 分开。<br>它不会对网站隐藏自动化痕迹，也不会绕过验证。",
    ),
    art: ["limits", LIMITS],
  },
  {
    title: say("Pick one to start with", "挑一件，交给它"),
    text: say("Copy it and say it to your agent.", "复制下来，对你的 Agent 说。"),
    art: ["", ERRAND_LIST],
    go: say("Start browsing", "开始使用"),
  },
];
const LAST = ACTS.length - 1;

ACTS.forEach(({ title, text, art, more = "" }, n) => {
  const act = document.createElement("section");
  act.innerHTML = `<h1 class="a">${title}</h1><p class="a" style="--i:1">${text}</p>${
    art ? `<div class="art ${art[0]} a" style="--i:2">${art[1]}</div>` : ""
  }${more}`;
  byId("stage").append(act);
  const dot = document.createElement("button");
  dot.setAttribute("role", "tab");
  dot.setAttribute("aria-label", `${n + 1} / ${ACTS.length}`);
  dot.addEventListener("click", () => go(n));
  byId("dots").append(dot);
});

let at = -1, open = false;
function go(n) {
  at = Math.max(0, Math.min(LAST, n));
  document.body.dataset.at = at; // the light outside follows it
  [...byId("stage").children].forEach((act, i) => {
    act.classList.toggle("on", i === at);
    act.inert = i !== at;
  });
  [...byId("dots").children].forEach((dot, i) => dot.setAttribute("aria-selected", i === at));
  byId("back").inert = at === 0;
  if (at) open = true;
  document.body.classList.toggle("open", open);
  byId("cord").inert = open;
  byId("next").textContent = open ? ACTS[at].go ?? say("Next", "下一步") : say("Raise the blind", "拉开百叶窗");
  byId("skip").hidden = at === LAST;
}
/** The glass mists over again, and behind it is the start page, whose glass looks the same. */
function leave() {
  if (document.body.classList.contains("leaving")) return;
  const away = () => location.replace("newtab.html" + location.hash);
  if (!dew || calm) return away();
  const theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  dew.show(skies[theme], MISTED[theme]);
  document.body.classList.add("leaving");
  setTimeout(away, 700);
}
const next = () => (!open ? raise() : at === LAST ? leave() : go(at + 1));
byId("back").setAttribute("aria-label", say("Back", "上一步"));
byId("skip").textContent = say("Skip", "跳过");
byId("next").addEventListener("click", next);
byId("back").addEventListener("click", () => go(at - 1));
byId("skip").addEventListener("click", () => go(LAST));
addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" && at < LAST) next();
  else if (e.key === "ArrowLeft") go(at - 1);
  else if (e.key === "Enter" && e.target === document.body) next();
});

// The first act begins with the blind of the app's icon. Its pull can be clicked, or drawn down and let go.
const SLATS = 5, PULL = 36;
byId("blind").innerHTML = Array.from(
  { length: SLATS },
  (_, i) => `<div style="--i:${i}">${i === SLATS - 1 ? '<button id="cord"></button>' : ""}</div>`,
).join("");
const cord = byId("cord");
cord.setAttribute("aria-label", say("Raise the blind", "拉开百叶窗"));
function raise() {
  open = true;
  go(0);
  if (!calm) setTimeout(firstWipe, 1700);
}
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

// Behind it the sun comes up, and the glass is misted. Wiped for long enough, the glass clears altogether.
const skies = {};
let dew, wiped = 0, hand = null;
async function mist() {
  const small = (name) => {
    const picture = new Image();
    picture.src = SMALL_SKIES[name];
    return picture.decode().then(() => picture);
  };
  [skies.dark, skies.light] = await Promise.all(["morning-dark", "morning"].map(small));
  await document.querySelector(".sky img").decode();
  dew = createDew(document.querySelector("canvas"), { still: calm });
  dew.show(skies.dark, MISTED.dark);
  document.body.classList.add("ready");
  dew.drip(2);
}
/** One stroke along the horizon shows what the glass can do, unless somebody has begun already. */
function firstWipe() {
  const start = performance.now();
  requestAnimationFrame(function stroke(now) {
    if (hand || at || !dew) return;
    const way = Math.min((now - start) / 1300, 1), x = way * way * (3 - 2 * way);
    dew.wipe(innerWidth * (0.6 + 0.33 * x), innerHeight * (0.8 - 0.07 * Math.sin(x * 3.6)));
    if (way < 1) requestAnimationFrame(stroke);
    else dew.lift();
  });
}
addEventListener("pointermove", ({ clientX: x, clientY: y }) => {
  if (at || !open || !dew || calm || hand?.x === x && hand.y === y) return;
  if (hand) wiped += Math.min(Math.hypot(x - hand.x, y - hand.y), 200);
  else dew.lift();
  hand = { x, y };
  dew.wipe(x, y);
  if (wiped < innerWidth * 1.2 || document.body.classList.contains("clear")) return;
  document.body.classList.add("clear");
  byId("hint").textContent = say("Good morning", "早安");
});
document.documentElement.addEventListener("pointerleave", () => {
  dew?.lift();
  hand = null;
});

// The third act: the control bar works as the real one does. It waits, you take over, and it goes on where you leave it.
const CODE = "407291";
let typing;
function control(who) {
  const boxes = [...document.querySelectorAll(".code i")], yours = who === "user", order = who === "agent";
  document.querySelector(".control").dataset.who = who;
  byId("who").textContent = t(yours ? "youInControl" : order ? "agentInControl" : "agentNeedsYouHere");
  byId("toggle").textContent = yours ? t("returnToAgent") : t("takeOver");
  byId("page").textContent = order ? say("My order", "我的订单") : say("Sign in", "登录");
  clearInterval(typing);
  let typed = yours && !calm ? 0 : CODE.length;
  const type = () => {
    boxes.forEach((box, i) => box.textContent = who !== "wait" && i < typed ? CODE[i] : "");
    if (typed++ >= CODE.length) clearInterval(typing);
  };
  type();
  if (yours && !calm) typing = setInterval(type, 160);
}
byId("toggle").addEventListener("click", () => {
  control(document.querySelector(".control").dataset.who === "user" ? "agent" : "user");
});
control("wait");

// The last act: a sentence to take along.
const errands = [...document.querySelectorAll(".errand")];
errands.forEach((errand, i) =>
  errand.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(ERRANDS[i]);
    } catch {
      getSelection().selectAllChildren(errand.querySelector("q"));
      document.execCommand("copy");
      getSelection().empty();
    }
    for (const one of errands) {
      const taken = one === errand;
      one.classList.toggle("taken", taken);
      one.querySelector("em").textContent = taken ? say("Copied", "已复制") : say("Copy", "复制");
    }
  })
);
go(0);
mist();
