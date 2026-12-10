#!/usr/bin/env node
import { connect } from "node:net";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { openSync, readFileSync } from "node:fs";
import { app, paths, showBrowser } from "./paths.mjs";
import { say } from "./i18n.mjs";
const argv = process.argv.slice(2);
const flag = (f) => {
  const i = argv.indexOf(f);
  return i >= 0 ? argv[i + 1] : undefined;
};
const verb = argv[0]?.startsWith("-") ? "run" : argv[0] || "run";
const dial = () =>
  new Promise((ok) => {
    const s = connect(paths.socket);
    s.once("connect", () => ok(s));
    s.once("error", () => ok(null));
  });
async function ensure() {
  let s = await dial();
  if (s) return [s, false];
  const log = openSync(paths.log, "a", 0o600);
  spawn(process.execPath, [join(app, "src", "host.mjs"), ...(argv.includes("--dev") ? ["--dev"] : [])], {
    detached: true,
    stdio: ["ignore", log, log],
  }).unref();
  for (let k = 0; k < 400 && !s; k++) {
    await new Promise((r) => setTimeout(r, 50));
    s = await dial();
  }
  if (!s) {
    console.error(say("没有启动成功，日志在 ", "Could not start; the log is at ") + paths.log);
    process.exit(1);
  }
  return [s, true];
}
const ask = (s, req) =>
  new Promise((ok) => {
    s.write(JSON.stringify(req) + "\n");
    createInterface({ input: s }).on("line", (l) => ok(JSON.parse(l))).on("close", () => ok({}));
  });
const OWNER = () => ({
  agent: say("Agent 在操作", "agent in control"),
  agentDelegatedToUser: say("你在控制", "you are in control"),
  user: say("已结束", "finished"),
});

if (verb === "start") {
  const [s, fresh] = await ensure();
  s.end();
  console.log(fresh ? say("已启动", "Started") : say("已经在运行", "Already running"));
  // Typed by a person, so show it. A browser an agent starts stays in the background.
  if (!argv.includes("--background")) await showBrowser();
} else if (verb === "show") {
  const [s] = await ensure();
  s.end();
  await showBrowser(Number(argv[1]) || undefined);
} else if (verb === "stop") {
  const s = await dial();
  if (s) await ask(s, { stop: true });
  console.log(s ? say("已停止", "Stopped") : say("没有在运行", "Not running"));
} else if (verb === "status") {
  const s = await dial();
  if (!s) console.log(say("没有在运行", "Not running"));
  else {
    const { status } = await ask(s, { status: true });
    const m = Math.round(status.uptime / 60000);
    console.log(
      say(
        `运行中，${m} 分钟，执行过 ${status.runs} 段脚本`,
        `Running for ${m} min, ${status.runs} script${status.runs === 1 ? "" : "s"} run`,
      ),
    );
    for (const x of status.spaces) {
      console.log(
        `  #${x.id} ${x.name}${say("（", " (")}${OWNER()[x.ownership]}${say("）", ")")}${
          x.tabs.map((t) => "\n      " + (t.title || t.url)).join("")
        }`,
      );
    }
  }
} else if (verb === "ui") {
  // The manager page runs in its own process, so it can start and stop the browser.
  const file = join(paths.root, "ui.json");
  const read = () => {
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  const alive = async (u) =>
    u &&
    (await fetch(`http://127.0.0.1:${u.port}/api/ping`, { headers: { "x-token": u.token } }).then((r) => r.ok, () =>
      false));
  let u = read();
  if (argv.includes("--stop")) {
    if (await alive(u)) process.kill(u.pid);
    console.log(say("已关闭", "Closed"));
  } else {
    if (!(await alive(u))) {
      const log = openSync(join(paths.root, "ui.log"), "a", 0o600);
      spawn(process.execPath, [join(app, "src", "ui.mjs")], { detached: true, stdio: ["ignore", log, log] }).unref();
      u = null;
      for (let k = 0; k < 100 && !(await alive(u)); k++) {
        await new Promise((r) => setTimeout(r, 50));
        u = read();
      }
    }
    if (!(await alive(u))) {
      console.error(
        say("管理页没有启动成功，日志在 ", "The manager page did not start; the log is at ") +
          join(paths.root, "ui.log"),
      );
      process.exit(1);
    }
    const url = `http://127.0.0.1:${u.port}/?t=${u.token}`;
    console.log(url);
    if (process.platform === "darwin" && !argv.includes("--no-open")) spawn("open", [url], { stdio: "ignore" });
  }
} else if (verb === "install" || verb === "uninstall") {
  // The app is rebuilt or removed, so a running browser stops first (and is given a moment to quit).
  const s = await dial();
  if (s) {
    await ask(s, { stop: true });
    for (let k = 0; k < 50 && (await dial().then((x) => (x?.end(), !!x))); k++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    await new Promise((r) => setTimeout(r, 800));
  }
  const { install, uninstall } = await import("./install.mjs");
  if (verb === "uninstall") uninstall(argv);
  else {
    let made;
    try {
      made = await install(argv);
    } catch (e) {
      console.error(
        say(
          `\n  没有装完：${e.message}\n  处理好后再运行一次 daybreak install。\n`,
          `\n  Not installed: ${e.message}\n  Fix that, then run daybreak install again.\n`,
        ),
      );
      process.exit(1);
    }
    if (argv.includes("--no-start")) {
      console.log(
        say(
          "\n  装好了。运行 daybreak start 打开浏览器。\n",
          "\n  Installed. Run daybreak start to open the browser.\n",
        ),
      );
    } else if (made.app && !made.dev) {
      spawn("open", [made.app], { stdio: "ignore" });
      console.log(
        say(
          "\n  装好了，浏览器正在打开。\n  对你的 Agent 说：“用 daybreak 打开 example.com，截一张图给我”\n",
          "\n  Installed. The browser is opening.\n  Say to your agent: “Use daybreak to open example.com and send me a screenshot.”\n",
        ),
      );
    } // the app starts its own copy of the code
    else {
      argv.push("--dev");
      const [s2] = await ensure();
      s2.end();
      await showBrowser();
      console.log(
        say(
          "\n  装好了，浏览器已经打开。\n  对你的 Agent 说：“用 daybreak 打开 example.com，截一张图给我”\n",
          "\n  Installed. The browser is open.\n  Say to your agent: “Use daybreak to open example.com and send me a screenshot.”\n",
        ),
      );
    }
  }
} else if (verb === "skill") {
  process.stdout.write(readFileSync(paths.guide, "utf8").replaceAll("{{daybreak}}", join(app, "daybreak")));
} else if (verb === "run" || verb === "nodejs") {
  let script = flag("-e") ?? "";
  if (!script) { for await (const c of process.stdin.setEncoding("utf8")) script += c; }
  const [sock] = await ensure();
  const sdk = flag("--sdk-path");
  process.exitCode = 1;
  sock.write(JSON.stringify({ script, cwd: process.cwd(), ...(sdk && { sdkPath: resolve(sdk) }) }) + "\n");
  createInterface({ input: sock }).on("line", (l) => {
    const m = JSON.parse(l);
    if (m.out) process.stdout.write(m.out);
    if (m.err) process.stderr.write(m.err);
    if (m.exit !== undefined) process.exitCode = m.exit;
  });
} else {
  console.error(
    say("用法", "Usage") +
      `: daybreak install [--dev] [--no-start] | uninstall [--purge] | start [--dev] [--background] | show [${
        say("任务编号", "desk id")
      }] | run | status | stop | ui [--no-open|--stop] | skill`,
  );
  process.exitCode = 2;
}
