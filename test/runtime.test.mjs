import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { decode, encode } from "../src/cbor.mjs";
import { PipeCdp } from "../src/cdp.mjs";
import { capturePreviews, nextControl } from "../src/desks.mjs";
import { canUseDevice, devices, loadDecisions } from "../shell/lib/permissions.cjs";
import { fitPage, tabLayout, validTabWidth } from "../shell/lib/tab-layout.cjs";

test("a blocked Desk cannot be claimed, resumed or handed back through the usual controls", () => {
  const blocked = { agentBlocked: true, ownership: "user", locked: false };
  for (const event of ["toggle", "claim", "resume", "handoff", "complete"]) {
    assert.equal(nextControl(blocked, event), null);
  }
  assert.deepEqual(nextControl(blocked, "stop"), { ownership: "user", locked: true });
});

test("vertical tabs fit small windows without losing the preferred width", () => {
  const prefs = { verticalTabs: true, collapsedTabs: false, tabWidth: 260 };
  assert.equal(tabLayout(prefs, 640).left, 184);
  assert.equal(tabLayout(prefs, 800).left, 200);
  assert.equal(tabLayout(prefs, 1320).left, 260);
  assert.equal(tabLayout(prefs, 1320).top, 46);
  assert.equal(tabLayout(prefs, 1320, true).top, 81);
  assert.equal(tabLayout({ ...prefs, collapsedTabs: true }, 640).left, 56);
  assert.deepEqual(tabLayout({ ...prefs, verticalTabs: false }, 640), { left: 0, top: 84, gutter: 0 });
  for (const width of [184, 240, 360]) assert.ok(validTabWidth(width));
  for (const width of [183, 361, 180.5, "200", NaN]) assert.ok(!validTabWidth(width));
});

test("only changed bounds or corners are sent to a native page", () => {
  const calls = [];
  const tab = { view: { setBounds: (b) => calls.push(b.x), setBorderRadius: (r) => calls.push(r) } };
  const bounds = { x: 240, y: 46, width: 1080, height: 854 };
  fitPage(tab, bounds, 0);
  fitPage(tab, { ...bounds }, 0);
  fitPage(tab, bounds, 12);
  fitPage(tab, { ...bounds, x: 56, width: 1264 }, 12);
  assert.deepEqual(calls, [240, 0, 12, 56]);
});

test("media checks follow macOS changes without overriding site decisions", () => {
  assert.deepEqual(devices(["audio", "video"]), ["camera", "microphone"]);
  assert.deepEqual(devices(["unknown"]), []);
  for (const state of ["denied", "restricted", "unknown"]) assert.equal(canUseDevice("allow", state), false);
  assert.equal(canUseDevice("allow", "granted"), true);
  assert.equal(canUseDevice("block", "granted"), false);
  assert.equal(canUseDevice(undefined, "not-determined"), true);
});

test("old combined device grants need consent again and blocks stay blocked", () => {
  const perms = new Map();
  loadDecisions(perms, [
    ["Default https://test.example media", "allow"],
    ["Work https://test.example media", "block"],
    ["Default https://test.example notifications", "block"],
  ]);
  assert.deepEqual([...perms], [
    ["Work https://test.example camera", "block"],
    ["Work https://test.example microphone", "block"],
    ["Default https://test.example notifications", "block"],
  ]);
});

test("a message comes back from its bytes as it was", () => {
  const message = {
    numbers: [
      0,
      23,
      24,
      255,
      256,
      65535,
      65536,
      2 ** 31 - 1,
      2 ** 31,
      2 ** 53,
      -1,
      -25,
      -(2 ** 31),
      -(2 ** 31) - 1,
      -0,
      1.5,
    ],
    texts: ["", "é 日本 🎉", "half a pair \ud83c", "long ".repeat(20000)],
    others: [true, false, null, [], {}],
    "ключ": { "": "a name may be anything" },
  };
  assert.deepEqual(decode(encode(message)), message);
  // The browser sends what is not Latin in UTF-16, names too, and pictures as they are.
  assert.deepEqual(decode(Buffer.from("bf443a043b04443a043b04ff", "hex")), { "кл": "кл" });
  assert.equal(decode(Buffer.from("d643ffd8ff", "hex")), "/9j/");
  const page = { nodes: [{ name: "Save", sources: [1, "two", { three: 3 }] }], sources: "none" };
  assert.deepEqual(decode(encode(page), new Set(["sources"])), { nodes: [{ name: "Save" }] });
});

test("answers are told apart however the pipe cuts them", async () => {
  const read = new PassThrough();
  const pipe = new PipeCdp(new PassThrough(), read);
  const events = [];
  pipe.onEvent = (m) => events.push(m.params.n);
  const answers = Promise.all([pipe.send("a"), pipe.send("b")]);
  const bytes = Buffer.concat([
    encode({ method: "seen", params: { n: 1 } }),
    encode({ id: 2, result: "b".repeat(300) }),
    encode({ method: "seen", params: { n: 2 } }),
    encode({ id: 1, result: { id: 7 } }),
  ]);
  for (let i = 0; i < bytes.length; i += 5) read.write(bytes.subarray(i, i + 5));
  assert.deepEqual(await answers, [{ id: 7 }, "b".repeat(300)]);
  assert.deepEqual(events, [1, 2]);
});

test("late CDP replies cannot consume another request after timeout", async () => {
  const read = new PassThrough();
  const pipe = new PipeCdp(new PassThrough(), read);
  await assert.rejects(pipe.send("slow", {}, undefined, 5), /slow timed out/);
  assert.equal(pipe.pending.size, 0);
  const active = pipe.send("next");
  read.write(encode({ id: 1, result: "late" }));
  assert.equal(pipe.pending.size, 1);
  read.write(encode({ id: 2, result: "ok" }));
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
