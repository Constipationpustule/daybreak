// Long-lived process: owns the browser and the socket, and hot-reloads core.mjs and the extension.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import {
  chmodSync,
  constants,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { PipeCdp } from "./cdp.mjs";
import { dial } from "./client.mjs";
import { app, browserBinary, browserEnv, electronBinary, engine, paths } from "./paths.mjs";

const dev = process.argv.includes("--dev");
const EXT = join(app, "ext");
const SHELL = join(app, "shell");
const NOFOCUS = join(app, "mac", "nofocus.dylib");
const DISCLAIM = join(app, "mac", "disclaim");
const log = (...a) => console.log(new Date().toTimeString().slice(0, 8), ...a);

/**
 * Two processes started in the same moment both find no browser, and two browsers must never share a profile. So only
 * the one holding this lock starts it. The others end once it answers; if it was just closing, one of them takes over.
 * macOS releases the lock with the process, however that ends, so a crash leaves nothing to clean up.
 */
async function claim() {
  if (process.platform !== "darwin") return;
  const O_EXLOCK = 0x20; // not among Node's constants
  const { O_RDWR, O_CREAT, O_NONBLOCK } = constants;
  for (let k = 0; k < 400; k++) {
    try {
      return openSync(paths.lock, O_RDWR | O_CREAT | O_NONBLOCK | O_EXLOCK, 0o600);
    } catch (e) {
      if (e.code !== "EAGAIN") throw e;
    }
    if (await dial()) process.exit(0);
    await new Promise((r) => setTimeout(r, 50));
  }
  log("another process holds the browser but does not answer");
  process.exit(1);
}
await claim();
mkdirSync(join(paths.profile, "Default"), { recursive: true, mode: 0o700 });

// First run: keep the control button visible in the toolbar.
const prefs = join(paths.profile, "Default", "Preferences");
if (!existsSync(prefs)) {
  writeFileSync(
    prefs,
    JSON.stringify({
      extensions: { pinned_extensions: [readFileSync(join(app, "src", "ext-id.txt"), "utf8").trim()] },
    }),
    { mode: 0o600 },
  );
}

const t0 = performance.now();
const kind = engine();
// On the Mac the browser is started responsible for itself (mac/disclaim.c), so macOS asks about the camera or another
// app's data for DayBreak, whoever started it; the starter hands the focus guard on to the browser.
const disclaim = process.platform === "darwin" && existsSync(DISCLAIM);
const guard = existsSync(NOFOCUS) && process.platform === "darwin" &&
  (disclaim ? { DAYBREAK_INSERT: NOFOCUS } : { DYLD_INSERT_LIBRARIES: NOFOCUS });
const start = (bin, args, options) => disclaim ? spawn(DISCLAIM, [bin, ...args], options) : spawn(bin, args, options);
const extra = process.env.DAYBREAK_ARGS?.split(" ").filter(Boolean) || [];
const stdio = ["ignore", "ignore", process.env.DEBUG ? "inherit" : "ignore", "pipe", "pipe"];
const chrome = kind === "electron"
  // Our own shell: every tab, and the tab strip around them, is ours to draw.
  ? start(electronBinary(), [
    SHELL,
    "--remote-debugging-pipe",
    ...extra,
  ], /* the shell itself keeps an agent's pages awake, and lets the user's background tabs rest */ {
    env: browserEnv({
      DAYBREAK_PROFILE: join(paths.root, "electron-profile"),
      DAYBREAK_SHOW_FILE: paths.show,
      DAYBREAK_WELCOME: join(paths.root, "welcome.json"),
      ...guard,
    }),
    // Started from a folder on the Desktop, it would wait for macOS to ask the user whether DayBreak may read that folder.
    cwd: homedir(),
    stdio,
  })
  : start(browserBinary(), [
    `--user-data-dir=${paths.profile}`,
    "--remote-debugging-pipe",
    "--enable-unsafe-extension-debugging",
    // Without this the debugging pipe marks every page as driven by automation, the user's own browsing included.
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-crash-restore-bubble",
    "--disable-infobars",
    // Agent tabs work in the background; keep them at full speed. Covered windows still stop drawing.
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    // The PDF viewer downloads directly instead of opening a system save panel over the user's work.
    "--disable-features=PdfGetSaveDataInBlocks",
    // On the Mac a browser can run without a window, so one an agent starts shows nothing until it has work.
    ...(process.platform === "darwin" ? ["--use-mock-keychain", "--no-startup-window"] : ["--password-store=basic"]),
    ...extra,
  ], { env: { ...process.env, DAYBREAK_SHOW_FILE: paths.show, ...guard }, stdio });
const cdp = new PipeCdp(chrome.stdio[3], chrome.stdio[4]);
cdp.send("Browser.getVersion").then(() => log(`browser answered after ${Math.round(performance.now() - t0)}ms`)).catch(
  () => {},
);
const quit = (code) => {
  rmSync(paths.socket, { force: true });
  process.exit(code);
};
chrome.on("exit", (c) => {
  log("browser closed", c);
  quit(0);
});
for (const s of ["SIGINT", "SIGTERM"]) {
  process.on(s, () => {
    // Whoever calls from now on is to start a new browser, not to reach the one that is closing.
    rmSync(paths.socket, { force: true });
    cdp.send("Browser.close").catch(() => {});
    setTimeout(() => {
      chrome.kill();
      quit(0);
    }, 4000);
  });
}
process.on("uncaughtException", (e) => log("error", e.stack));
process.on("unhandledRejection", (e) => log("rejection", e?.stack || e));

/** Survives hot reloads. */
const state = {
  spaces: new Map(),
  nextId: 1,
  infos: new Map(),
  openers: new Map(),
  runs: 0,
  startedAt: Date.now(),
  dev: false,
  version: 0,
  reloads: [],
  browserPid: chrome.pid,
  engine: kind,
};
let core;
async function load() {
  const next = await import(`./core.mjs?v=${++state.version}`); // throws on a syntax error, leaving the running core in place
  await core?.dispose();
  core = next.createCore({ cdp, state, log, extDir: EXT, control, shell: kind === "electron" ? SHELL : null });
  await core.ready;
}
/** One reload at a time, each remembered so the manager page can show what happened. */
let queue = Promise.resolve();
function reload(kinds, by) {
  return (queue = queue.then(async () => {
    const t = performance.now();
    const rec = { at: Date.now(), kinds, by };
    try {
      await core.idle();
      if (kinds.includes("src")) await load();
      if (kinds.includes("ext")) await core.reloadExtension();
      log("hot reload:", kinds.join(", "));
      rec.ok = true;
    } catch (e) {
      log("hot reload failed, still running the previous code:", e.message);
      rec.ok = false;
      rec.error = e.message;
    }
    rec.ms = Math.round(performance.now() - t);
    state.reloads.unshift(rec);
    state.reloads.length = Math.min(state.reloads.length, 30);
    return rec;
  }));
}
/** Reload when the code changes. Can be switched while running. */
let watchers = [];
function setWatch(on) {
  for (const w of watchers) w.close();
  watchers = [];
  state.dev = on;
  if (!on) return log("stopped watching");
  let timer, what = new Set();
  const on_ = (kind) => (_, f) => {
    if (!f || f.startsWith(".")) return;
    what.add(kind);
    clearTimeout(timer);
    timer = setTimeout(() => {
      const kinds = [...what];
      what = new Set();
      reload(kinds, "file");
    }, 200);
  };
  watchers = [
    watch(
      join(app, "src"),
      (e, f) =>
        (f === "core.mjs" || f === "desks.mjs" || f === "policy.mjs" || f === "runner.mjs" || f === "snapshot.mjs") &&
        on_("src")(e, f),
    ),
    watch(kind === "electron" ? join(SHELL, "ui") : EXT, on_("ext")),
  ];
  log(`watching src/ and ${kind === "electron" ? "shell/ui/" : "ext/"}`);
}
const control = { reload: (kinds) => reload(kinds, "manual"), setWatch };
await load();
log(`ready in ${Math.round(performance.now() - t0)}ms`);

rmSync(paths.socket, { force: true });
createServer((c) => core.connect(c)).listen(paths.socket, () => chmodSync(paths.socket, 0o600));

if (dev) setWatch(true);
