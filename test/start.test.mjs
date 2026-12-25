// Starting the browser from several places in the same moment. Run: node --test test/start.test.mjs
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const home = mkdtempSync(join(tmpdir(), "daybreak-start-"));
const socket = join(home, "daemon.sock");
const env = { ...process.env, DAYBREAK_HOME: home, DAYBREAK_HIDDEN: "1" };
const SRC = join(import.meta.dirname, "..", "src");
const run = promisify(execFile);
const start = () => run(process.execPath, [join(SRC, "cli.mjs"), "start", "--background"], { env });
const browsers = () => readFileSync(join(home, "daemon.log"), "utf8").match(/browser answered/g).length;
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** The background processes of this test's own browser: they alone hold its log open. */
async function hosts() {
  const { stdout } = await run("lsof", ["-t", join(home, "daemon.log")]).catch((e) => e); // it fails when there are none
  return stdout.split("\n").filter(Boolean).map(Number);
}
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
  const asking = connect(socket).resume();
  asking.write('{"stop":true}\n');
  await once(asking, "close");
  assert.ok(!existsSync(socket), "by the time it has answered, no start can reach the browser that is closing");
  await start();
  await only();
  assert.equal(browsers(), 2);

  process.kill(await only(), "SIGKILL");
  assert.ok(existsSync(socket), "it had no time to clean up");
  await Promise.all([start(), start()]);
  await only();
  assert.equal(browsers(), 3);
});
