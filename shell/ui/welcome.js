let data = {};
try {
  data = JSON.parse(decodeURIComponent(location.hash.slice(1)) || "{}");
} catch {}
const zh = /^zh/i.test(data.lang || navigator.language || "");
document.documentElement.lang = zh ? "zh-CN" : "en";
if (data.still) document.documentElement.classList.add("still");
const say = (en, cn) => (zh ? cn : en);
document.title = say("Welcome", "欢迎使用 Daybreak");
const BURST = `<svg viewBox="0 0 22 22" class="burst">${
  [0, 45, 90, 180, 225, 270, 315].map((a, i) =>
    `<path class="d" style="--i:${i}" d="M8.5 1.6v2.8" transform="rotate(${a} 8.5 8.5)"/>`
  ).join("")
}<path class="p" d="M10.6 10.6l8.6 3.3-3.6 1.3-1.3 3.6z"/></svg>`;
const ARROW = `<svg viewBox="0 0 16 16"><path d="M3 8h10M9 4l4 4-4 4"/></svg>`;
const lines = `<div class="lines"><i></i><b></b><b></b><b></b><b></b></div>`;
const ART = {
  spaces:
    `<div class="art spaces a" style="--i:2"><div class="win">${lines}</div><div class="win work">${lines}<span class="cbar">${BURST}${
      say("Agent is in control", "Agent 正在操作")
    }</span></div><div class="win wait">${lines}<span class="cbar">${say("Needs you", "等你处理")}</span></div>
<small>Desk</small><small>${say("compare flight prices", "比较机票价格")}</small><small>${
      say("sign in to dashboard", "登录后台")
    }</small><span class="cap">${say("3 Desks", "3 个工作台")}</span><span class="count">${BURST} 1</span></div>`,
  behind:
    `<div class="art behind a" style="--i:2"><div class="win back work">${lines}</div><div class="win front">${lines}${lines}</div><span class="tag it">${
      say("Agent, in the background", "Agent，在后台")
    }</span><span class="tag you">${say("You", "你")}</span></div>`,
  control:
    `<div class="art control a" style="--i:2"><div class="win work page">${lines}${lines}</div><div class="bigbar" id="bigbar">${BURST}<div class="t"><b>${
      say("Book a table for Friday", "订周五晚上的餐厅")
    }</b><span></span></div><i class="go"></i><i class="stop">${say("Stop", "停止")}</i></div>
<svg class="pointer" viewBox="0 0 22 22"><path d="M5 3l12 6.2-5.1 1.7-1.7 5.1z" fill="currentColor" stroke="var(--bg)" stroke-width="1.2" stroke-linejoin="round"/></svg></div>`,
  walls: `<div class="art walls a" style="--i:2"><div><h3>${BURST}${say("An agent can use", "Agent 能用的")}</h3><p>${
    say("Pages in its own Desk", "它自己工作台里的网页")
  }</p><p>${say("Your sign-ins, on those pages", "这些网页上你的登录状态")}</p><p>${
    say("Downloads and screenshots", "下载和截图")
  }</p></div>
<div class="shut"><h3>${say("An agent cannot reach", "Agent 碰不到的")}</h3><p>${
    say("Cookies and saved logins", "Cookie 和保存的登录数据")
  }</p><p>${say("Your own tabs", "你自己的标签页")}</p><p>${
    say("Other Desks and profiles", "别的工作台和 Profile")
  }</p><p>${say("Files on your Mac", "这台 Mac 上的文件")}</p></div>
<span class="lock"><svg viewBox="0 0 20 20"><rect x="5" y="8.75" width="10" height="7.5" rx="2.25"/><path d="M7.25 8.75V7a2.75 2.75 0 0 1 5.5 0v1.75"/></svg></span></div>`,
};
const STEPS = [
  {
    solo: true,
    html:
      `<div class="halo a"><img class="hero" src="../../mac/icon.svg" alt="" onerror="this.parentNode.remove()"></div><h1 class="a" style="--i:1">Daybreak <em>${
        say("is ready", "准备好了")
      }</em></h1>
<p class="lede a" style="--i:2">${
        say(
          "Hand web tasks to your AI agents. They work in the background with your sign-ins while you keep working, and you can step in at any time.",
          "把网页上的事交给 AI Agent。它们用你的登录状态在后台办，你照常做自己的，随时可以接手。",
        )
      }</p>
<div class="caps a" style="--i:3">${
        (zh ? ["读网页", "点击和填表", "下载文件", "截图", "多任务并行"] : [
          "Reads pages",
          "Clicks and fills forms",
          "Downloads files",
          "Takes screenshots",
          "Many tasks at once",
        ]).map((c) => `<span>${c}</span>`).join("")
      }</div>`,
  },
  {
    eyebrow: say("01 · What agents do", "01 · Agent 能做什么"),
    title: say("Hand the browsing <em>to your agent</em>", "把上网的事<em>交给 Agent</em>"),
    art: "spaces",
    points: [
      say(
        "Opens sites already signed in as you. No passwords to hand over.",
        "直接用你已登录的状态打开网站，不用把密码交给它。",
      ),
      say(
        "Reads pages, clicks, fills forms, downloads files, takes screenshots.",
        "读网页、点击、填表、下载文件、截图。",
      ),
      say("Runs several tasks at once, each in its own Desk.", "多个任务同时进行，每个任务一个独立的工作台。"),
    ],
  },
  {
    eyebrow: say("02 · Out of your way", "02 · 不打扰你"),
    title: say("It works <em>in the background</em>", "它在<em>后台</em>干活"),
    art: "behind",
    points: [
      say("Never jumps to the front and never pops up system dialogs.", "不会跳到最前面，也不会弹出系统窗口。"),
      say("Your own tabs stay yours; agents work in theirs.", "你的标签页还是你的，Agent 只在它自己的里面操作。"),
      say(
        "Press ⌥S any time to see every Desk and what it is doing.",
        "随时按 ⌥S 查看所有工作台和它们在做什么。",
      ),
    ],
  },
  {
    eyebrow: say("03 · You are in charge", "03 · 你说了算"),
    title: say("Step in <em>whenever you want</em>", "<em>随时</em>接管"),
    art: "control",
    points: [
      say(
        "Sign-in, CAPTCHA or a two-step code: the agent hands the page to you.",
        "遇到登录、验证码或两步验证，Agent 会把页面交给你。",
      ),
      say(
        "Take over to use the page yourself, then Return to agent.",
        "点“接管”自己操作，弄完点“交还给 Agent”。",
      ),
      say(
        "Stop ends the task at once. Only you can give control back.",
        "点“停止”立即结束任务。只有你能把控制权交回去。",
      ),
    ],
  },
  {
    eyebrow: say("04 · Clear limits", "04 · 边界清楚"),
    title: say("Your accounts <em>stay yours</em>", "账号<em>始终是你的</em>"),
    art: "walls",
    points: [
      say("An agent only reaches pages in its own Desk.", "Agent 只能碰它自己工作台里的网页。"),
      say(
        "Profiles keep separate sets of sign-ins, such as Personal and Work.",
        "Profile 把不同账号的登录分开，比如个人和工作。",
      ),
    ],
    noes: [
      say(
        "It does not hide automation from websites or get round their checks.",
        "它不会对网站隐藏自动化痕迹，也不会绕过网站的验证。",
      ),
    ],
  },
  {
    solo: true,
    html: `<div class="eyebrow a">${say("05 · Try it", "05 · 现在试试")}</div><h1 class="a" style="--i:1">${
      say("Say this <em>to your agent</em>", "对你的 Agent <em>说这句话</em>")
    }</h1>
<div class="try a" style="--i:2"><small>${
      say("Tell your agent", "告诉你的 Agent")
    }</small><div class="say"><q id="prompt">${
      say(
        "Use daybreak to open example.com and send me a screenshot.",
        "用 daybreak 打开 example.com，截一张图给我。",
      )
    }</q><button class="pill" id="copy"><span>${
      say("Copy", "复制")
    }</span></button></div><div id="agents"></div></div>`,
  },
];
const stage = document.getElementById("stage");
const dots = document.getElementById("dots");
STEPS.forEach((s, n) => {
  const e = document.createElement("section");
  e.className = "step" + (s.solo ? " solo" : "");
  e.innerHTML = s.html ||
    `<div class="text"><span class="num">0${n}</span><div class="eyebrow a">${s.eyebrow}</div><h1 class="a" style="--i:1">${s.title}</h1><ul>${
      s.points.map((p, i) => `<li class="a" style="--i:${i + 2}">${p}</li>`).join("")
    }${
      (s.noes || []).map((p, i) => `<li class="no a" style="--i:${i + 2 + s.points.length}">${p}</li>`).join("")
    }</ul></div>${ART[s.art]}`;
  stage.append(e);
  const d = document.createElement("button");
  d.setAttribute("role", "tab");
  d.setAttribute("aria-label", `${n + 1} / ${STEPS.length}`);
  d.addEventListener("click", () => go(n));
  dots.append(d);
});
let at = -1;
function go(n) {
  n = Math.max(0, Math.min(STEPS.length - 1, n));
  if (n === at) return;
  at = n;
  [...stage.children].forEach((e, i) => {
    e.classList.toggle("on", i === n);
    e.classList.toggle("past", i < n);
    e.inert = i !== n;
  });
  [...dots.children].forEach((d, i) => {
    d.classList.toggle("on", i === n);
    d.setAttribute("aria-selected", i === n);
  });
  const last = n === STEPS.length - 1;
  document.getElementById("back").classList.toggle("show", n > 0);
  document.getElementById("next").innerHTML =
    (last
      ? say("Start browsing", "开始使用")
      : n === 0
      ? say("See what it can do", "看看它能做什么")
      : say("Next", "下一步")) + ARROW;
  document.getElementById("skip").hidden = last;
}
const done = () => location.replace("newtab.html");
document.getElementById("back").textContent = say("Back", "上一步");
document.getElementById("skip").textContent = say("Skip", "跳过");
document.getElementById("next").addEventListener("click", () => (at === STEPS.length - 1 ? done() : go(at + 1)));
document.getElementById("back").addEventListener("click", () => go(at - 1));
document.getElementById("skip").addEventListener("click", () => go(STEPS.length - 1));
stage.addEventListener("click", (e) => {
  if (e.target.closest("[data-next]")) go(at + 1);
  else if (e.target.closest("[data-done]")) done();
});
addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight" || e.key === "Enter") {
    e.preventDefault();
    at === STEPS.length - 1 ? (e.key === "Enter" && done()) : go(at + 1);
  } else if (e.key === "ArrowLeft") go(at - 1);
});
// The control bar in step 3 goes back and forth, as it does when you take over and hand back.
let yours = false;
const bar = document.getElementById("bigbar");
function flip() {
  bar.classList.toggle("you", yours);
  const who = bar.querySelector(".t span"), b = bar.querySelector(".go");
  who.textContent = yours ? say("You're in control", "由你控制") : say("Agent is in control", "Agent 正在操作");
  b.textContent = yours ? say("Return to agent", "交还给 Agent") : say("Take over", "接管");
  for (const x of [who, b]) {
    x.style.animation = "none";
    void x.offsetWidth;
    x.style.animation = "";
  }
  yours = !yours;
}
flip();
setInterval(flip, 2600);
const box = document.getElementById("agents");
if (data.skillInstalled) box.textContent = say("Shared agent skill installed.", "已安装通用 Agent 技能。");
else {
  box.append(say("Give your agent the guide with ", "把使用说明交给你的 Agent："));
  const c = document.createElement("code");
  c.textContent = "daybreak skill";
  box.append(c);
}
const btn = document.getElementById("copy");
btn.addEventListener("click", async () => {
  const text = document.getElementById("prompt").textContent;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const r = document.createRange();
    r.selectNodeContents(document.getElementById("prompt"));
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    document.execCommand("copy");
  }
  btn.querySelector("span").textContent = say("Copied", "已复制");
  setTimeout(() => (btn.querySelector("span").textContent = say("Copy", "复制")), 1600);
});
go(0);
