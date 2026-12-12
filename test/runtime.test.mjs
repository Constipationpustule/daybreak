import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { PipeCdp } from "../src/cdp.mjs";
import { capturePreviews, nextControl } from "../src/desks.mjs";

test("late CDP replies cannot consume another request after timeout", async () => {
  const read = new PassThrough();
  const pipe = new PipeCdp(new PassThrough(), read);
  await assert.rejects(pipe.send("slow", {}, undefined, 5), /slow timed out/);
  assert.equal(pipe.pending.size, 0);
  const active = pipe.send("next");
  read.write('{"id":1,"result":"late"}\0');
  assert.equal(pipe.pending.size, 1);
  read.write('{"id":2,"result":"ok"}\0');
  assert.equal(await active, "ok");
  assert.equal(pipe.pending.size, 0);
});

test("closing the pipe releases outstanding calls", async () => {
  const read = new PassThrough();
  const pipe = new PipeCdp(new PassThrough(), read);
  const active = pipe.send("next");
  read.destroy();
  await assert.rejects(active, /browser closed/);
  assert.equal(pipe.pending.size, 0);
});

test("preview workers process every desk once with bounded concurrency", async () => {
  const desks = Array.from({ length: 20 }, (_, i) => i);
  const seen = [];
  let busy = 0, peak = 0;
  await capturePreviews(desks, async (id) => {
    seen.push(id);
    peak = Math.max(peak, ++busy);
    await new Promise((resolve) => setImmediate(resolve));
    busy--;
  });
  assert.equal(peak, 3);
  assert.deepEqual(seen, desks);
});

test("only manual return releases a user takeover or stop", () => {
  const running = { ownership: "agent", locked: false };
  for (const event of ["toggle", "stop"]) {
    const locked = nextControl(running, event);
    assert.equal(locked.locked, true);
    for (const action of ["claim", "resume", "handoff", "complete"]) assert.equal(nextControl(locked, action), null);
    assert.deepEqual(nextControl(locked, "toggle"), running);
  }
});

test("voluntary handoff can resume, completed desks require claim", () => {
  const running = { ownership: "agent", locked: false };
  const waiting = nextControl(running, "handoff");
  assert.equal(waiting.ownership, "agentDelegatedToUser");
  assert.deepEqual(nextControl(waiting, "resume"), running);
  const done = nextControl(running, "complete");
  assert.equal(nextControl(done, "resume"), null);
  assert.equal(nextControl(done, "handoff"), null);
  assert.deepEqual(nextControl(done, "claim"), running);
});
