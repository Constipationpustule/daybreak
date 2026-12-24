// Reaching the background process that runs the browser: from the command line, and for tools that connect over MCP.
import { connect } from "node:net";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { openSync } from "node:fs";
import { app, paths } from "./paths.mjs";
import { say } from "./i18n.mjs";

/** Agents often run commands in a sandbox, where neither the browser's socket nor its folder can be reached. */
const explained = (e) =>
  e.code !== "EPERM" && e.code !== "EACCES" ? e : new Error(
    say(
      `这条命令在沙箱里运行，连不上浏览器（${e.message}）。请在沙箱外重新运行同一条命令；需要批准的话，先问用户。`,
      `This command runs in a sandbox that cannot reach the browser (${e.message}). Run the same command again outside the sandbox, asking the user first if that needs approval.`,
    ),
  );

/** A connection to the background process, or null when it is not running. */
export const dial = () =>
  new Promise((ok, fail) => {
    const s = connect(paths.socket);
    s.once("connect", () => ok(s));
    s.once("error", (e) => (explained(e) === e ? ok(null) : fail(explained(e))));
  });

/** A connection, starting the browser first if need be, and whether it had to be started. */
export async function ensure({ dev = false } = {}) {
  let s = await dial();
  if (s) return [s, false];
  let log;
  try {
    log = openSync(paths.log, "a", 0o600);
  } catch (e) {
    throw explained(e);
  }
  spawn(process.execPath, [join(app, "src", "host.mjs"), ...(dev ? ["--dev"] : [])], {
    detached: true,
    stdio: ["ignore", log, log],
  }).unref();
  for (let k = 0; k < 400 && !s; k++) {
    await new Promise((r) => setTimeout(r, 50));
    s = await dial();
  }
  if (!s) throw new Error(say("没有启动成功，日志在 ", "Could not start; the log is at ") + paths.log);
  return [s, true];
}

/** Runs a script. Its output goes to `out` and `err` as it comes; resolves to its exit code. */
export const run = (s, request, { out, err }) =>
  new Promise((ok) => {
    let code = 1;
    s.write(JSON.stringify(request) + "\n");
    s.once("close", () => ok(code)); // also when this side ends it
    createInterface({ input: s }).on("line", (l) => {
      const m = JSON.parse(l);
      if (m.out) out(m.out);
      if (m.err) err(m.err);
      if (m.exit !== undefined) code = m.exit;
    });
  });
