// Tabs asleep: which of the user's tabs give their memory back, and what is there when they come back.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { launch, sleep, until } from "./harness.mjs";

const site = createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  const body = {
    "/typed": "<input id=field>",
    "/editor": "<div contenteditable>Notes</div>",
    "/order": "<form method=post action=/ordered><button>Order</button></form>",
  }[req.url] ?? "";
  res.end(`<title>${req.url}</title>${body}<div style="height:5000px"></div>`);
});
let b, base;
const send = (name, arg) => b.ev(b.ui, `browser.send(${JSON.stringify(name)}, ${JSON.stringify(arg ?? null)})`);
const loaded = (path) =>
  until(() => b.ev(b.ui, `state.tabs.some((t) => t.id === state.active && t.url.endsWith("${path}") && !t.loading)`));
const open = async (path) => {
  await send("newTab");
  await until(() => b.ev(b.ui, `state.tabs.find((t) => t.id === state.active)?.url === ""`));
  await send("navigate", base + path);
  await loaded(path);
  return b.session(base + path);
};
const choose = async (path) => {
  await b.ev(b.ui, `browser.send("selectTab", state.tabs.find((t) => t.url.endsWith("${path}")).id)`);
  await loaded(path);
};
/** A page with no process of its own left does not answer. */
const awake = (page) => Promise.race([b.ev(page, "true").catch(() => false), sleep(1000).then(() => false)]);

before(async () => {
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${site.address().port}`;
  b = await launch({ out: tmpdir(), env: { DAYBREAK_SLEEP_AFTER: "1500" } });
});
after(async () => {
  await b.close();
  site.close();
});

test("an idle tab sleeps, and comes back at the same place with its history", async () => {
  await open("/first");
  await send("navigate", base + "/second");
  await loaded("/second");
  const page = await b.session(base + "/second");
  await b.ev(page, "scrollTo(0, 1200)");
  await open("/front");
  await until(async () => !(await awake(page)), 10000);
  assert.ok(await b.ev(b.ui, `state.tabs.some((t) => t.title === "/second")`), "the tab stays, with its title");
  await choose("/second");
  const back = await b.session(base + "/second");
  await until(() => b.ev(back, "scrollY === 1200"));
  assert.ok(await b.ev(b.ui, "state.nav.back"), "and can still go back");
});

test("a tab with typed text, an editor, a form's answer or an agent in it stays awake", async () => {
  const typed = await open("/typed");
  await b.ev(typed, "field.value = 'half a sentence'");
  const editor = await open("/editor");
  await b.ev(await open("/order"), "document.querySelector('button').click()");
  await loaded("/ordered");
  const ordered = await b.session(base + "/ordered");
  await b.agent(`const desk = await taskSpace("work"); await desk.page("p1").goto("${base}/agent");`);
  const agents = await b.session(base + "/agent");
  const plain = await open("/plain");
  await open("/front-again");
  await until(async () => !(await awake(plain)), 10000);
  await sleep(2000);
  for (const page of [typed, editor, ordered, agents]) assert.ok(await awake(page));
});
