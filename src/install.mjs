// `daybreak install`: everything needed, in one go. On a Mac it fetches Electron (a fixed version, checked against the
// checksums Electron publishes), builds /Applications/Daybreak.app, puts a `daybreak` command on the PATH and writes
// the shared skill under ~/.agents/skills, linked into the agents' own skill folders. The browser then opens on a welcome page. Running it again repairs or updates
// the installation. `daybreak uninstall` removes the installation; browser data stays unless --purge is given.
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { app, paths } from "./paths.mjs";
import { say } from "./i18n.mjs";

/** The Electron the tests run on. */
export const ELECTRON = "44.12.2";
const HOME = homedir();
const tilde = (p) => p.replace(HOME, "~");
const APP = process.env.DAYBREAK_APP || "/Applications/Daybreak.app";
const BIN_DIR = join(HOME, ".local", "bin");
const BIN = join(BIN_DIR, "daybreak");
const SKILL = join(HOME, ".agents", "skills", "daybreak");
// Agents that look for skills in a folder of their own: each gets a link to the shared one, if that agent is installed.
const AGENT_SKILLS = [join(HOME, ".claude", "skills", "daybreak"), join(HOME, ".codex", "skills", "daybreak")];
const MARK = "installed by `daybreak install`";
const DESCRIPTION =
  "Use the user's own browser (Daybreak) for web tasks: open sites with the user's sign-ins, read pages, click, fill forms, download, take screenshots. Each task runs in its own Desk in the background without taking focus; the user can watch and take over.";
const sq = (s) => "'" + s.replaceAll("'", "'\\''") + "'";

// ---- how it looks in the terminal: the app's blue, a ticking mark while a step runs, a tick when it is done ----------
const tty = !!process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const rgb = ([r, g, b], s) => (tty ? `\x1b[38;2;${r};${g};${b}m${s}\x1b[0m` : s);
const BLUE = [91, 140, 255], VIOLET = [123, 97, 255];
const cols = (s) => [...s].reduce((n, ch) => n + (ch.codePointAt(0) > 0x2e80 ? 2 : 1), 0);
const pad = (s, n) => s + " ".repeat(Math.max(1, n - cols(s)));
function banner(line) {
  const word = "Daybreak";
  const t = (i) => BLUE.map((f, k) => Math.round(f + ((VIOLET[k] - f) * i) / (word.length - 1)));
  console.log(
    `\n  ${rgb(BLUE, "◉")} ${paint("1", [...word].map((ch, i) => rgb(t(i), ch)).join(""))}\n    ${paint("2", line)}\n`,
  );
}
class Step {
  constructor(label) {
    this.label = label;
    this.i = 0;
    this.extra = "";
    if (tty) {
      this.timer = setInterval(() => this.draw(), 80);
      this.draw();
    }
  }
  draw() {
    process.stdout.write(
      `\r\x1b[2K  ${rgb(BLUE, "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"[this.i++ % 10])} ${pad(this.label, 14)}${paint("2", this.extra)}`,
    );
  }
  progress(part, text) {
    const n = 24, k = Math.round(part * n);
    this.extra = rgb(BLUE, "━".repeat(k)) + paint("2", "─".repeat(n - k)) + "  " + text;
  }
  end(sign, detail) {
    clearInterval(this.timer);
    const line = `  ${sign} ${pad(this.label, 14)}${detail}`;
    if (tty) process.stdout.write(`\r\x1b[2K${line}\n`);
    else console.log(line);
  }
  done(detail) {
    this.end(paint("32", "✓"), paint("2", detail));
  }
  skip(detail) {
    this.end(paint("33", "·"), paint("2", detail));
  }
  fail(detail) {
    this.end(paint("31", "✗"), detail);
  }
}
async function stepped(label, work) {
  const s = new Step(label);
  try {
    return await work(s);
  } catch (e) {
    s.fail(e.message.split("\n")[0]);
    e.shown = true;
    throw e;
  }
}
const run = (cmd, args) =>
  new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", fail);
    p.on("close", (code) => (code === 0
      ? ok(out)
      : fail(new Error(`${cmd} ${say("失败", "failed")}: ${out.trim().split("\n").slice(-6).join("\n")}`))));
  });

/** Where the installed code lives: inside the app (the default), or this folder when installed with --dev. */
let home = app;
export async function install(argv = []) {
  if (Number(process.versions.node.split(".")[0]) < 20) {
    throw new Error(
      say(
        `需要 Node.js 20 或更新的版本，现在是 ${process.version}`,
        `Needs Node.js 20 or newer; this is ${process.version}`,
      ),
    );
  }
  const dev = argv.includes("--dev");
  banner(say("Daybreak · 把网页上的事交给 Agent · 安装", "Daybreak · hand web tasks to your agents · install"));
  // Run from inside a downloaded app: the app is already built, so only the command and the skill are added.
  const packed = existsSync(join(app, "..", "..", "MacOS", "Electron"));
  if (packed && app.startsWith("/Volumes/")) {
    throw new Error(
      say(
        "先把 Daybreak 拖进「应用程序」文件夹，再从那里运行",
        "Drag Daybreak into Applications first, then run this from there",
      ),
    );
  }
  if (packed) {
    for (const name of ["Electron", say("应用", "App")]) {
      new Step(name).skip(say("已经在下载的应用里", "already in the downloaded app"));
    }
  } else if (process.platform === "darwin") {
    await stepped("Electron", electron);
    await stepped(say("应用", "App"), (s) => build(s, dev));
    if (!dev) home = join(APP, "Contents", "Resources", "daybreak");
  } else {new Step(say("浏览器", "Browser")).skip(
      say(
        "不是 macOS：不生成应用，用 Chromium（/usr/bin/chromium，或用 DAYBREAK_BIN 指定）",
        "Not macOS: no app; Chromium is used (/usr/bin/chromium, or DAYBREAK_BIN)",
      ),
    );}
  await stepped(say("命令", "Command"), command);
  await stepped(say("Agent 技能", "Agent skill"), skill);
  // The browser opens on a welcome page the next time it starts, which is in a moment.
  writeFileSync(join(paths.root, "welcome.json"), "{}", { mode: 0o600 });
  return { app: packed ? join(app, "..", "..", "..") : process.platform === "darwin" ? APP : null, dev };
}
const sha256 = (file) =>
  new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (d) => h.update(d)).on("error", fail).on("end", () => ok(h.digest("hex")));
  });
/** A copy Electron's own tools already downloaded on this Mac (their shared cache), if there is one. It is checked like a fresh download. */
function cachedZip(name) {
  const dir = join(HOME, "Library", "Caches", "electron");
  try {
    for (const d of readdirSync(dir)) {
      const f = join(dir, d, name);
      if (existsSync(f)) return f;
    }
  } catch {}
  return null;
}

/** Fetches a URL and hands over its body in pieces; gives up when nothing arrives for 20 seconds. */
async function fetchBody(url, each) {
  if (new URL(url).protocol !== "https:") throw new Error(say("下载地址必须使用 HTTPS", "Downloads require HTTPS"));
  const stop = new AbortController();
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(new Error(say("20 秒没有数据", "no data for 20 seconds"))), 20000);
  };
  arm();
  try {
    const r = await fetch(url, { signal: stop.signal, headers: { Accept: "application/octet-stream" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (new URL(r.url).protocol !== "https:") {
      throw new Error(say("下载重定向必须使用 HTTPS", "Download redirects require HTTPS"));
    }
    const total = Number(r.headers.get("content-length")) || 0;
    for await (const c of r.body) {
      arm();
      await each(c, total);
    }
  } finally {
    clearTimeout(timer);
    stop.abort();
  } // also drops a connection left half-read
}

/** Electron, unpacked into browser/electron/. One already there is kept, whatever its version. */
export async function electron(s) {
  const dir = join(app, "browser", "electron"), target = join(dir, "Electron.app");
  // Electron.app and the licences that ship with it (Electron's, and Chromium's with its third-party components): build.sh puts both in the app.
  if (existsSync(target) && existsSync(join(dir, "LICENSES.chromium.html"))) {
    return s.skip(say("已有，不重新下载", "already here, not downloaded again"));
  }
  const name = `electron-v${ELECTRON}-darwin-${process.arch === "arm64" ? "arm64" : "x64"}.zip`;
  const distribution = readFileSync(join(app, "src", "electron-distribution.txt"), "utf8");
  const [want, , asset] =
    distribution.split("\n").map((line) => line.trim().split(/\s+/)).find(([, archive]) => archive === name) || [];
  if (!/^[0-9a-f]{64}$/.test(want) || !/^\d+$/.test(asset)) {
    throw new Error(say(`缺少 ${name} 的官方发布校验信息`, `Missing official release metadata for ${name}`));
  }
  const mirror = process.env.ELECTRON_MIRROR;
  const sources = [
    [say("自定义镜像", "custom mirror"), mirror && `${mirror.replace(/\/?$/, "/")}v${ELECTRON}/${name}`],
    ["GitHub Releases", `https://github.com/electron/electron/releases/download/v${ELECTRON}/${name}`],
    ["GitHub Release API", `https://api.github.com/repos/electron/electron/releases/assets/${asset}`],
  ].filter(([, url]) => url);
  const unpack = async (from) => {
    const tmp = join(dir, ".unpack");
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    s.extra = say("解压中", "unpacking");
    await run("ditto", ["-x", "-k", from, tmp]);
    rmSync(target, { recursive: true, force: true });
    renameSync(join(tmp, "Electron.app"), target);
    for (const f of ["LICENSE", "LICENSES.chromium.html"]) renameSync(join(tmp, f), join(dir, f));
    rmSync(tmp, { recursive: true, force: true });
  };
  const had = cachedZip(name);
  if (had && (await sha256(had).catch(() => "")) === want) {
    await unpack(had);
    return s.done(
      `${ELECTRON} · ${
        say("本机已有，已核对校验和，没有重新下载", "already on this Mac, checksum verified, not downloaded again")
      }`,
    );
  }
  const tried = [];
  for (const [n, [source, url]] of sources.entries()) {
    const downloadDir = mkdtempSync(join(tmpdir(), "daybreak-electron-"));
    const zip = join(downloadDir, name);
    const out = createWriteStream(zip);
    let broken = null;
    out.on("error", (e) => (broken = e));
    const hash = createHash("sha256");
    let got = 0;
    const t0 = Date.now();
    try {
      await fetchBody(url, async (c, total) => {
        // A crawl (GitHub from some networks) is given up for the next source, unless this one is the last.
        const secs = (Date.now() - t0) / 1000;
        if (n < sources.length - 1 && secs > 12 && got / secs < 1048576 && (!total || got < total * 0.6)) {
          throw new Error(say("太慢", "too slow"));
        }
        if (broken) throw broken;
        hash.update(c);
        got += c.length;
        if (!out.write(c)) await once(out, "drain");
        s.progress(
          total ? got / total : 0,
          `${(got / 1048576).toFixed(0)}${total ? "/" + (total / 1048576).toFixed(0) : ""} MB · ${source}`,
        );
      });
      await new Promise((ok, fail) => out.end((e) => (e ? fail(e) : ok())));
      if (hash.digest("hex") !== want) {
        throw new Error(say("和官方校验和不一致", "does not match the official checksum"));
      }
      await unpack(zip);
      return s.done(`${ELECTRON} · ${say("已核对校验和", "checksum verified")} · ${source}`);
    } catch (e) {
      out.destroy();
      tried.push(`${source}: ${e.message}`);
      s.extra = say("换一个下载源", "trying another source");
    } finally {
      rmSync(downloadDir, { recursive: true, force: true });
    }
  }
  throw new Error(say(`没下载成功（${tried.join("；")}）`, `Download failed (${tried.join("; ")})`));
}

async function build(s, dev) {
  s.extra = say("生成图标、装进“应用程序”", "drawing the icon, putting it in Applications");
  const out = await run("sh", [join(app, "mac", "build.sh"), ...(dev ? ["--dev"] : [])]);
  s.done(
    APP +
      (/focus guard/.test(out)
        ? say("（没有 Xcode 命令行工具，少了不抢焦点的保护）", " (no Xcode command line tools, so no focus guard)")
        : ""),
  );
}

/** A small `daybreak` in ~/.local/bin that runs this copy with this Node, so it works from any folder and any agent. */
async function command(s) {
  if (existsSync(BIN) && !readFileSync(BIN, "utf8").includes(MARK)) {
    return s.skip(
      say(
        `${tilde(BIN)} 已被别的程序占用，没有覆盖；可以用 ${join(app, "daybreak")}`,
        `${tilde(BIN)} belongs to another program and was left alone; use ${join(app, "daybreak")}`,
      ),
    );
  }
  mkdirSync(BIN_DIR, { recursive: true });
  writeFileSync(BIN, `#!/bin/sh\n# daybreak, ${MARK} from ${home}\nexec ${sq(join(home, "daybreak"))} "$@"\n`, {
    mode: 0o755,
  });
  const onPath = (process.env.PATH || "").split(delimiter).includes(BIN_DIR);
  s.done(
    `daybreak → ${tilde(BIN)}` + (onPath ? "" : say(
      `；把 export PATH="$HOME/.local/bin:$PATH" 加进 ~/.zshrc`,
      `; add export PATH="$HOME/.local/bin:$PATH" to ~/.zshrc`,
    )),
  );
}

const ours = (p) => {
  try {
    return /^name: daybreak$/m.test(readFileSync(join(p, "SKILL.md"), "utf8"));
  } catch {
    return false;
  }
};
const isLink = (p) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};
/** Removes what is ours under that name; a folder of someone else's is left alone. */
function clear(p) {
  if (!existsSync(p) && !isLink(p)) return true;
  if (isLink(p) || ours(p)) {
    rmSync(p, { recursive: true, force: true });
    return true;
  }
  return false;
}

/** Writes the guide as a shared skill. */
async function skill(s) {
  const cmd = existsSync(BIN) && readFileSync(BIN, "utf8").includes(MARK) ? BIN : join(home, "daybreak");
  const md =
    `---\nname: daybreak\ndescription: ${
      JSON.stringify(DESCRIPTION)
    }\n---\n\n<!-- ${MARK}; run it again after updating daybreak -->\n\n` +
    readFileSync(paths.guide, "utf8").replaceAll("{{daybreak}}", cmd);
  if (!clear(SKILL)) {
    throw new Error(
      say(`${tilde(SKILL)} 已有别的技能，没有覆盖`, `${tilde(SKILL)} holds another skill and was left alone`),
    );
  }
  mkdirSync(SKILL, { recursive: true });
  writeFileSync(join(SKILL, "SKILL.md"), md);
  const linked = [];
  for (const p of AGENT_SKILLS) {
    if (!existsSync(join(p, "..", "..")) || !clear(p)) continue;
    mkdirSync(join(p, ".."), { recursive: true });
    symlinkSync(SKILL, p);
    linked.push(tilde(p));
  }
  s.done([tilde(SKILL), ...linked].join(" · "));
}

export function uninstall(argv) {
  banner(say("卸载", "Uninstall"));
  const gone = [];
  for (const p of AGENT_SKILLS) if (isLink(p) && clear(p)) gone.push(tilde(p));
  if (existsSync(SKILL) && clear(SKILL)) gone.push(tilde(SKILL));
  if (existsSync(BIN) && readFileSync(BIN, "utf8").includes(MARK)) {
    rmSync(BIN);
    gone.push(tilde(BIN));
  }
  const launcher = join(APP, "Contents", "MacOS", "Daybreak");
  if (existsSync(launcher) && readFileSync(launcher, "utf8").includes("src/cli.mjs")) {
    rmSync(APP, { recursive: true, force: true });
    gone.push(APP);
  }
  new Step(say("已移除", "Removed")).done(gone.join(" · ") || say("没有要移除的", "nothing to remove"));
  if (argv.includes("--purge")) {
    rmSync(paths.root, { recursive: true, force: true });
    new Step(say("浏览器数据", "Browser data")).done(
      say(`已删除（含登录）：${tilde(paths.root)}`, `deleted (sign-ins too): ${tilde(paths.root)}`),
    );
  } else {new Step(say("浏览器数据", "Browser data")).skip(
      say(
        `保留在 ${tilde(paths.root)}（含登录）；要一起删，用 daybreak uninstall --purge`,
        `kept in ${tilde(paths.root)} (sign-ins too); to delete it as well, use daybreak uninstall --purge`,
      ),
    );}
}
