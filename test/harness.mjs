// Starts the Electron build with its window hidden and a fresh data folder, for the scripts that drive its interface.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

process.env.DAYBREAK_HOME = mkdtempSync(join(tmpdir(), "daybreak-look-"));
const { PipeCdp } = await import("../src/cdp.mjs");
const { createCore } = await import("../src/core.mjs");
const { app, paths, electronBinary, browserEnv } = await import("../src/paths.mjs");

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Asks until `fn` gives something truthy (a page that is reloading only answers once it is back), or gives up. */
export const until = async (fn, ms = 15000) => {
  for (const end = Date.now() + ms;; await sleep(150)) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      if (Date.now() > end) throw e;
    }
    if (Date.now() > end) throw new Error("gave up waiting");
  }
};
export { app };

/** Launches the browser and returns what the scripts drive it with. Pictures go to `out`; `before` is for Electron itself. */
export async function launch({ out, env = {}, args = [], before = [], log = () => {} }) {
  mkdirSync(out, { recursive: true });
  const shell = join(app, "shell");
  const state = { spaces: new Map(), nextId: 1, infos: new Map(), openers: new Map(), runs: 0, startedAt: Date.now() };
  const child = spawn(
    electronBinary(),
    [...before, shell, "--remote-debugging-pipe", "--disable-renderer-backgrounding", ...args],
    {
      env: browserEnv({ DAYBREAK_HIDDEN: "1", DAYBREAK_PROFILE: join(paths.root, "electron-profile"), ...env }),
      stdio: ["ignore", "inherit", "inherit", "pipe", "pipe"],
    },
  );
  const cdp = new PipeCdp(child.stdio[3], child.stdio[4]);
  const core = createCore({ cdp, state, log, extDir: join(app, "ext"), shell });
  await core.ready;

  /** Runs an agent script the way the CLI does and returns everything it printed. */
  const agent = (script) =>
    new Promise((ok) => {
      const c = new PassThrough();
      let text = "";
      c.end = (d) => {
        if (d) text += d;
        ok(text);
      };
      const write = c.write.bind(c);
      core.connect(c);
      write(JSON.stringify({ script, cwd: app }) + "\n");
      c.write = (d) => {
        text += d;
        return true;
      };
    });
  const session = async (match) => {
    const { targetInfos } = await cdp.send("Target.getTargets");
    const t = targetInfos.find((t) => t.type === "page" && t.url.includes(match));
    return t && (await cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).sessionId;
  };
  const ev = async (sid, expression) => {
    const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sid);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const shot = async (sid, file) => {
    const r = await Promise.race([cdp.send("Page.captureScreenshot", { format: "png" }, sid), sleep(8000)]);
    if (r?.data) writeFileSync(join(out, file), Buffer.from(r.data, "base64"));
    return !!r?.data;
  };
  // Our own pages, once they have drawn themselves (a slow machine takes longer to start the browser).
  let ui;
  await until(async () =>
    (ui ??= await session("/ui/shell.html")) && ev(ui, "state?.tabs.some(t => t.id === state.active)")
  );
  const bar = await session("/ui/bar.html");
  const close = async () => {
    await core.dispose();
    child.kill();
  };
  return { state, cdp, core, agent, session, ev, shot, ui, bar, close };
}
