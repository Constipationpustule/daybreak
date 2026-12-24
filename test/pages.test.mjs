// Several pages loaded at the same time, through the command line. Run: node --test test/pages.test.mjs
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";

const home = mkdtempSync(join(tmpdir(), "daybreak-pages-"));
const env = { ...process.env, DAYBREAK_HOME: home, DAYBREAK_HIDDEN: "1" };
const CLI = join(import.meta.dirname, "..", "src", "cli.mjs");
let site, base, loading = 0, most = 0;
/** Answers kept back until six pages are waiting for theirs. */
const held = [];

const run = (script) =>
  new Promise((ok) =>
    execFile(
      process.execPath,
      [CLI, "run", "-e", script],
      { env },
      (error, out, err) => ok({ failed: !!error, text: out + err }),
    )
  );
/** What `readPages` gives for the paths, and the pages left open afterwards. */
const read = async (
  paths,
  { fn = "(p) => p.evaluate(() => document.querySelector('h1').textContent)", options } = {},
) => {
  const r = await run(`const { task } = await openTask("read");
    const results = await readPages(task, ${JSON.stringify(paths.map((p) => new URL(p, base).href))}, ${fn}, ${
    JSON.stringify(options)
  });
    return { results, left: (await task.pages()).length };`);
  assert.equal(r.failed, false, r.text);
  return JSON.parse(r.text);
};

before(async () => {
  const answers = {
    "/login": (r) => r.setHeader("set-cookie", "sid=1; SameSite=Strict; Path=/") && r.end("<h1>in</h1>"),
    "/moved": (r) => r.writeHead(302, { location: "/there" }).end(),
    "/script-moved": (r) => r.end("<h1>first</h1><script>location.replace('/there')</script>"),
    "/hangs": () => {},
    "/slow-picture": (r) => r.end("<h1>text</h1><img src=/hangs>"),
    "/shuts": (r) => r.end("<script>window.close()</script>"),
    "/pops-up": (r) => r.end("<h1>text</h1><script>open('/other')</script>"),
    "/file": (r) => r.setHeader("content-disposition", "attachment; filename=a.bin") && r.end("x"),
  };
  site = http.createServer((q, r) => {
    r.setHeader("content-type", "text/html");
    if (answers[q.url]) return answers[q.url](r);
    if (q.url === "/favicon.ico") return r.end();
    most = Math.max(most, ++loading);
    const answer = () => {
      loading--;
      r.end(`<h1>${q.url} ${q.headers.cookie ?? "no cookie"}</h1>`);
    };
    if (!q.url.startsWith("/together")) return answer();
    held.push(answer);
    if (held.length === 6) held.splice(0).forEach((answer) => answer());
  });
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${site.address().port}`;
});
after(() => {
  execFileSync(process.execPath, [CLI, "stop"], { env });
  site.closeAllConnections();
  site.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

test("pages load at the same time, in order, six at most, and are closed", async () => {
  const paths = Array.from({ length: 12 }, (_, i) => `/together${i}`);
  const { results, left } = await read(paths);
  assert.deepEqual(results.map((r) => r.value), paths.map((p) => `${p} no cookie`));
  assert.equal(most, 6);
  assert.equal(left, 1);
});

test("one that fails does not stop the others", async () => {
  const { results, left } = await read(["/ok", "http://127.0.0.1:1/", "file:///etc/hosts", "/file", "/hangs"], {
    options: { timeout: 1500 },
  });
  assert.match(results[0].value, /^\/ok/);
  assert.match(results[1].error, /ERR_/);
  assert.match(results[2].error, /may not open file/);
  assert.match(results[3].error, /ERR_ABORTED/);
  assert.match(results[4].error, /timed out|not loaded/);
  assert.equal(left, 1);
  const thrown = await read(["/a", "/b"], {
    fn: "(p, url) => { if (url.endsWith('a')) throw new Error('mine'); return url; }",
  });
  assert.equal(thrown.results[0].error, "mine");
  assert.match(thrown.results[1].value, /\/b$/);
});

test("a page that forwards is read where it ends, and one with a slow picture as it is", async () => {
  const { results } = await read(["/moved", ...Array(10).fill("/script-moved")]);
  for (const { value } of results) assert.match(value, /^\/there/);
  const slow = await read(["/slow-picture"], { options: { timeout: 1000 } });
  assert.equal(slow.results[0].value, "text");
});

test("a page that closes itself or opens windows does not disturb the rest", async () => {
  const shut = await read(["/shuts", "/ok"]);
  assert.ok(shut.results[0].error);
  assert.match(shut.results[1].value, /^\/ok/);
  const closed = await read(["/a", "/b"], { fn: "async (p) => { await p.close(); return 'read'; }" });
  assert.deepEqual(closed.results.map((r) => r.value), ["read", "read"]);
  const { results, left } = await read(Array(9).fill("/pops-up"));
  assert.deepEqual(results.map((r) => r.value), Array(9).fill("text"));
  assert.equal(left, 1);
});

test("with no room for a page, each address says so", async () => {
  const r = await run(`const { task } = await openTask("no room");
    for (let i = 0; i < 7; i++) await task.newPage();
    return (await readPages(task, ["${base}/x", "${base}/y"], (p) => p.title())).map((r) => r.error);`);
  assert.equal(r.failed, false, r.text);
  assert.equal(r.text.match(/Page budget reached/g).length, 2);
});

test("sign-ins kept to their own site are sent, as when the user types the address", async () => {
  await read(["/login"]);
  assert.match((await read(["/me"])).results[0].value, /sid=1/);
});

test("pages that are open already leave less room, and are kept", async () => {
  const r = await run(`const { task } = await openTask("full");
    for (let i = 0; i < 6; i++) await task.newPage();
    const results = await readPages(task, ["${base}/x", "${base}/y"], (p) => p.title());
    return [results.filter((r) => r.error).length, (await task.pages()).length];`);
  assert.equal(r.text.trim(), "[0,7]");
});
