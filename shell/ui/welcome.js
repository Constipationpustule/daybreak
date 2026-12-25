let data = {};
try {
  data = JSON.parse(decodeURIComponent(location.hash.slice(1)) || "{}");
} catch {}
const zh = /^zh/i.test(data.lang || navigator.language || "");
document.documentElement.lang = zh ? "zh-CN" : "en";
if (data.still) document.documentElement.classList.add("still");
const say = (en, cn) => (zh ? cn : en);
const byId = (id) => document.getElementById(id);
document.title = say("Welcome", "欢迎使用 DayBreak");

const BURST = `<svg viewBox="0 0 22 22" class="burst">${
  [0, 45, 90, 180, 225, 270, 315].map((a, i) =>
    `<path class="d" style="--i:${i}" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`
  ).join("")
}<path class="p" d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z"/></svg>`;
const win = (kind, title, body) =>
  `<div class="win ${kind}"><header><i></i><i></i><i></i><span>${title}</span></header>${body}</div>`;
const rows = (list) =>
  `<ul class="rows">${list.map(([a, b]) => `<li><span>${a}</span><b>${b}</b></li>`).join("")}</ul>`;
const field = (name, value) => `<label>${name}<span>${value}</span></label>`;

const ART = {
  tasks: win(
    "agent",
    say("Compare flights", "比较机票价格"),
    rows([["07:40", "¥1,280"], ["09:15", "¥1,460"], ["13:20", "¥980"], ["18:05", "¥1,150"]]) +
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
      `<em class="state">${say("Needs you", "等你确认")}</em>`,
  ),
  behind: win(
    "agent",
    say("Compare flights", "比较机票价格"),
    rows([["07:40", "¥1,280"], ["09:15", "¥1,460"], ["13:20", "¥980"], ["18:05", "¥1,150"]]) +
      `<em class="state">${BURST}${say("Agent", "Agent")}</em>`,
  ) + win(
    "yours",
    say("Weekend plan", "周末计划"),
    `<h3>${say("Two days in Kyoto", "京都两日")}</h3><p>${
      say("Saturday: walk along the river, then", "周六：先沿着河边散步，然后")
    }<i class="caret"></i></p><em class="state">${say("You", "你")}</em>`,
  ),
  control: win(
    "agent",
    say("Sign in", "登录"),
    `<h3>${
      say("Enter the code we sent you", "输入收到的验证码")
    }</h3><div class="code"><i>4</i><i>0</i><i>7</i><i></i><i></i><i></i></div>`,
  ) +
    `<div id="bar">${BURST}<div><b>${
      say("Check my order", "查一下订单")
    }</b><span></span></div><i class="go"></i><i class="stop">${say("Stop", "停止")}</i></div>`,
  limits: `<div class="panel"><h3>${say("It can use", "它能用")}</h3><p>${
    say("Pages in its own Desk", "自己工作台里的网页")
  }</p><p>${say("Your sign-ins, on those pages", "这些网页上的登录状态")}</p><p>${
    say("Downloads and screenshots", "下载和截图")
  }</p></div><div class="panel shut"><h3>${say("It cannot reach", "它碰不到")}</h3><p>${
    say("Cookies and saved logins", "Cookie 和保存的登录数据")
  }</p><p>${say("Your own tabs", "你自己的标签页")}</p><p>${
    say("Other Desks and profiles", "别的工作台和 Profile")
  }</p><p>${say("Files on your Mac", "这台 Mac 上的文件")}</p></div>`,
};
const STEPS = [
  {
    title: "DayBreak",
    text: say("Done before daybreak.", "天亮之前，都办好了。"),
  },
  {
    art: "tasks",
    title: say("Hand the browsing to your agent", "上网的事，交给 Agent"),
    text: say(
      "It uses the sites you are signed in to: reads, clicks, fills forms, downloads. Several tasks run at once.",
      "它用你登录好的网站，读网页、点击、填表、下载。几件事可以同时办。",
    ),
  },
  {
    art: "behind",
    title: say("You carry on with yours", "你忙你的"),
    text: say(
      "It works in the background, never jumps in front of you and leaves your tabs alone. Press ⌥S to see how it is going.",
      "它在后台干活，不会跳到你面前，也不动你的标签页。想看进度，按 ⌥S。",
    ),
  },
  {
    art: "control",
    title: say("Step in whenever you want", "随时可以接手"),
    text: say(
      "At a sign-in or a code it waits for you. Take over, do that step, then return the page. Stop ends the task at once.",
      "碰到登录或验证码，它会等你。点“接管”自己操作，弄完再交还。<br>点“停止”，任务马上结束。",
    ),
  },
  {
    art: "limits",
    title: say("Your accounts stay yours", "账号始终是你的"),
    text: say(
      "Profiles keep work and personal sign-ins apart. Agents do not hide from websites or get round their checks.",
      "工作和个人的登录，可以用 Profile 分开。<br>它不会对网站隐藏自动化痕迹，也不会绕过验证。",
    ),
  },
  {
    title: say("Say this to your agent", "对你的 Agent 说"),
    more: `<div class="say a" style="--i:1"><q id="prompt">${
      say("Use daybreak to open example.com and send me a screenshot.", "用 daybreak 打开 example.com，截一张图给我。")
    }</q><button class="pill" id="copy">${say("Copy", "复制")}</button></div><p class="a" style="--i:2">${
      data.skillInstalled
        ? say("The guide for agents is installed.", "给 Agent 看的使用说明已经装好。")
        : say("Give your agent the guide with ", "把使用说明交给你的 Agent：") + "<code>daybreak skill</code>"
    }</p>`,
  },
];
const LAST = STEPS.length - 1;

STEPS.forEach((s, n) => {
  const step = document.createElement("section");
  step.innerHTML = `${
    s.art ? `<div class="art ${s.art} a">${ART[s.art]}</div>` : ""
  }<h1 class="a" style="--i:1">${s.title}</h1>${s.text ? `<p class="a" style="--i:2">${s.text}</p>` : ""}${
    s.more || ""
  }`;
  byId("stage").append(step);
  const dot = document.createElement("button");
  dot.setAttribute("role", "tab");
  dot.setAttribute("aria-label", `${n + 1} / ${STEPS.length}`);
  dot.addEventListener("click", () => go(n));
  byId("dots").append(dot);
});

let at = -1;
function go(n) {
  at = Math.max(0, Math.min(LAST, n));
  document.body.dataset.at = at; // the light outside and the blind follow it
  [...byId("stage").children].forEach((e, i) => {
    e.classList.toggle("on", i === at);
    e.inert = i !== at;
  });
  [...byId("dots").children].forEach((d, i) => d.setAttribute("aria-selected", i === at));
  byId("back").classList.toggle("show", at > 0);
  byId("cord").inert = at > 0;
  byId("next").textContent = at === LAST
    ? say("Start browsing", "开始使用")
    : at === 0
    ? say("Raise the blind", "拉开看看")
    : say("Next", "下一步");
  byId("skip").hidden = at === LAST;
}
const next = () => (at === LAST ? location.replace("newtab.html") : go(at + 1));
byId("back").textContent = say("Back", "上一步");
byId("skip").textContent = say("Skip", "跳过");
byId("cord").setAttribute("aria-label", say("Raise the blind", "拉开百叶窗"));
byId("next").addEventListener("click", next);
byId("cord").addEventListener("click", next);
byId("back").addEventListener("click", () => go(at - 1));
byId("skip").addEventListener("click", () => go(LAST));
addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" && at < LAST) go(at + 1);
  else if (e.key === "ArrowLeft") go(at - 1);
  else if (e.key === "Enter" && e.target === document.body) next();
});

// The control bar goes back and forth, as it does when you take over and hand back.
let yours = false;
function flip() {
  const bar = byId("bar");
  bar.classList.toggle("you", yours);
  bar.querySelector("span").textContent = yours
    ? say("You're in control", "由你控制")
    : say("Agent is in control", "Agent 正在操作");
  bar.querySelector(".go").textContent = yours ? say("Return to agent", "交还给 Agent") : say("Take over", "接管");
  yours = !yours;
}
flip();
setInterval(flip, 2600);

byId("copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(byId("prompt").textContent);
  } catch {
    getSelection().selectAllChildren(byId("prompt"));
    document.execCommand("copy");
  }
  byId("copy").textContent = say("Copied", "已复制");
  setTimeout(() => (byId("copy").textContent = say("Copy", "复制")), 1600);
});
go(0);
