// `daybreak mcp` as a client sees it, with a real browser behind it. Run: node --test test/mcp.test.mjs
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";

const home = mkdtempSync(join(tmpdir(), "daybreak-mcp-"));
const env = { ...process.env, DAYBREAK_HOME: home, DAYBREAK_HIDDEN: "1" };
const CLI = join(import.meta.dirname, "..", "src", "cli.mjs");
const FORM = `<title>Form</title><form action=/hello><input name=who aria-label=Name><select name=how aria-label=How>
<option>Hi<option>Dear</select><button>Greet</button></form><a target=_blank href=/other>Other</a>`;
let site, base, server, n = 0;
const waiting = new Map();

const request = (method, params) =>
  new Promise((ok) => {
    waiting.set(++n, ok);
    server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
  });
const call = async (name, args) => {
  const { result } = await request("tools/call", { name, arguments: args });
  return { ...result, text: result.content[0].text };
};
const idIn = (text) => Number(text.match(/^spaceId (\d+)$/m)[1]);

before(async () => {
  site = http.createServer((q, r) => {
    const url = new URL(q.url, "http://site");
    r.setHeader("content-type", "text/html");
    r.end(
      url.pathname === "/hello"
        ? `<title>Hello</title><h1>${url.searchParams.get("how")} ${url.searchParams.get("who")}</h1>`
        : url.pathname === "/other"
        ? "<title>Other</title><h1>Another page</h1>"
        : FORM,
    );
  });
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${site.address().port}`;
  server = spawn(process.execPath, [CLI, "mcp"], { env, stdio: ["pipe", "pipe", "inherit"] });
  createInterface({ input: server.stdout }).on("line", (line) => {
    const m = JSON.parse(line); // nothing else may be on standard output
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  });
});
after(() => {
  server.stdin.end();
  execFileSync(process.execPath, [CLI, "stop"], { env });
  site.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

test("a client is told what there is and how to use it", async () => {
  const { result } = await request("initialize", { protocolVersion: "2025-03-26" });
  assert.equal(result.protocolVersion, "2025-03-26");
  assert.match(result.instructions, /one call/);
  const { tools } = (await request("tools/list")).result;
  assert.deepEqual(tools.map((t) => t.name), [
    "browser_steps",
    "browser_read",
    "browser_run",
    "browser_finish",
    "browser_guide",
  ]);
  assert.ok(tools.every((t) => t.inputSchema.type === "object" && !t.script));
  assert.equal((await request("nothing/like-this")).error.code, -32601);
  assert.match((await call("browser_guide", {})).text, /^# daybreak/);
  assert.match((await call("browser_guide", { topic: "files" })).text, /^# Files/);
  assert.equal((await call("browser_guide", { topic: "../guide" })).isError, true);
});

test("a whole form is done in one call, and the page that follows comes back with it", async () => {
  const r = await call("browser_steps", {
    goal: "greet",
    steps: [
      { action: "open", value: base },
      { action: "fill", target: "input", value: "Ada" },
      { action: "select", target: "select", value: "Dear" },
      { action: "click", target: "loc=role:button[name='Greet']" },
      { action: "wait", target: "h1" },
      { action: "text", target: "h1" },
      { action: "screenshot" },
    ],
  });
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /6\. text h1: \["Dear Ada"\]/);
  assert.match(r.text, /heading "Dear Ada"/);
  assert.equal(r.content[1].mimeType, "image/png");
  assert.equal(Buffer.from(r.content[1].data, "base64").toString("latin1", 1, 4), "PNG");
  await call("browser_finish", { spaceId: idIn(r.text) });
});

test("a failed step stops the list and shows the page it stopped at", async () => {
  const r = await call("browser_steps", {
    goal: "stop",
    steps: [{ action: "open", value: base }, { action: "click", target: "#missing" }, { action: "click", target: "a" }],
  });
  assert.equal(r.isError, true);
  assert.match(r.text, /1\. open: ok/);
  assert.match(r.text, /button "Greet"/);
  assert.match(r.text, /2\. click #missing failed, and the steps after it were not done/);
  const next = await call("browser_steps", {
    goal: "stop",
    spaceId: idIn(r.text),
    steps: [{ action: "click", target: "a" }],
  });
  assert.equal(next.isError, false, next.text);
  assert.match(next.text, /1\. click a: ok, continued in the new page p2/);
  assert.match(next.text, /heading "Another page"/);
  assert.match((await call("browser_finish", { spaceId: idIn(r.text) })).text, /finished/);
});

test("several addresses are read in one call", async () => {
  const urls = [base + "/other", "http://127.0.0.1:1/", base + "/hello?how=Hi&who=Ada"];
  const r = await call("browser_read", { goal: "read", urls, target: "h1" });
  assert.equal(r.isError, false, r.text);
  const [first, failed, last] = r.text.split("\n").slice(1).map((line) => JSON.parse(line));
  assert.deepEqual(first, { url: urls[0], value: ["Another page"] });
  assert.match(failed.error, /ERR_/);
  assert.deepEqual(last.value, ["Hi Ada"]);
  await call("browser_finish", { spaceId: idIn(r.text) });
});

test("a script runs, and a cancelled one ends", async () => {
  const r = await call("browser_run", { script: `return [1, 2].map((x) => x * 2)` });
  assert.deepEqual([r.text, r.isError], ["[2,4]", false]);
  const started = Date.now();
  const long = call("browser_run", { script: "await new Promise((r) => setTimeout(r, 60000))" });
  setTimeout(() => {
    server.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: n } }) + "\n",
    );
  }, 500);
  assert.equal((await long).isError, true);
  assert.ok(Date.now() - started < 10000);
});
