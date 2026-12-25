// Starting the browser from several places in the same moment. Run: node --test test/start.test.mjs
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const home = mkdtempSync(join(tmpdir(), "daybreak-start-"));
const env = { ...process.env, DAYBREAK_HOME: home, DAYBREAK_HIDDEN: "1" };
const SRC = join(import.meta.dirname, "..", "src");
const run = promisify(execFile);
const daybreak = (...args) => run(process.execPath, [join(SRC, "cli.mjs"), ...args], { env });
const start = () => daybreak("start", "--background");
const browsers = () => readFileSync(join(home, "daemon.log"), "utf8").match(/browser answered/g).length;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** The background processes of this test's own browser: they alone hold its log open. */
const hosts = async () => (await run("lsof", ["-t", join(home, "daemon.log")])).stdout.trim().split("\n").map(Number);
/** The one background process, once any others have seen that it is there. */
async function only() {
  for (let k = 0; k < 40 && (await hosts()).length !== 1; k++) await sleep(50);
  const left = await hosts();
  assert.equal(left.length, 1, "one background process stays");
  return left[0];
}

const options = { skip: process.platform !== "darwin" };
after(async () => {
  if (process.platform === "darwin") { for (const pid of await hosts()) process.kill(pid); }
  rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

test("starts in the same moment share one browser", options, async () => {
  await Promise.all(Array.from({ length: 5 }, start));
  await only();
  assert.equal(browsers(), 1);
});

test("a browser that was stopped, or whose background process was killed, starts again", options, async () => {
  await daybreak("stop");
  await start();
  await only();
  assert.equal(browsers(), 2);

  process.kill(await only(), "SIGKILL");
  assert.ok(existsSync(join(home, "daemon.sock")), "it had no time to clean up");
  await Promise.all([start(), start()]);
  await only();
  assert.equal(browsers(), 3);
});
