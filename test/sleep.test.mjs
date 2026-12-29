// Tabs asleep: which of the user's tabs give their memory back, and what is there when they come back.
// And pages at rest: nobody sees an agent's page in the background, so it is drawn only while a script uses it.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { launch, sleep, until } from "./harness.mjs";

const asked = [];
const site = createServer((req, res) => {
  if (req.url !== "/favicon.ico") asked.push(req.url);
  if (req.url === "/late.js") return void (arrive = () => res.end());
  res.setHeader("content-type", "text/html");
  const body = {
    "/typed": "<input id=field>",
    "/editor": "<div contenteditable>Notes</div>",
    "/order": "<form method=post action=/ordered><button>Order</button></form>",
    "/late": "<script src=/late.js></script>",
    "/later": "<script src=/late.js></script>",
    "/opener": "<a href=/opened target=_blank>Open</a>",
    "/opened": "<script>document.title = `${innerWidth} x ${innerHeight}`</script>",
  }[req.url] ?? "";
  res.end(`<title>${req.url}</title>${body}<div style="height:5000px"></div>`);
});
let b, base, arrive;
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
/** How often a page is drawn in half a second. */
const frames = (page) =>
  b.ev(
    page,
    `new Promise((ok) => {
      let n = 0;
      const count = () => {
        n++;
        requestAnimationFrame(count);
      };
      requestAnimationFrame(count);
      setTimeout(() => ok(n), 500);
    })`,
  );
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
  await b.ev(
    typed,
    `field.value = "half a sentence";
    asked = 0;
    Object.defineProperty(document, "designMode", { get: () => (asked++, "off") });`,
  );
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
  assert.equal(await b.ev(typed, "asked"), 1, "and is not asked again until the user has been back");
});

test("closing all other tabs wakes none of those asleep on their way out", async () => {
  await open("/front-last");
  const asleep = [await open("/next"), await open("/after"), await open("/kept")];
  await choose("/front-last");
  for (const page of asleep) await until(async () => !(await awake(page)), 10000);
  asked.length = 0;
  await b.ev(b.ui, `browser.send("closeOthers", state.tabs.at(-1).id)`);
  await loaded("/kept");
  await until(() => b.ev(b.ui, "state.tabs.length === 1"));
  assert.deepEqual(asked, ["/kept"]);
});

test("a tab in another Desk of the user's own sleeps too, and is awake for an agent that takes the Desk over", async () => {
  await send("newSpace");
  const key = await until(() => b.ev(b.ui, "state.space.key"));
  const page = await open("/other");
  await send("openSpace", 0);
  await until(async () => !(await awake(page)), 10000);
  const { id } = [...b.state.spaces.values()].find((s) => s.groupId === key);
  const said = await b.agent(`const task = await claimTaskSpace(${id});
    const { page } = (await task.tabs()).find((tab) => tab.url.endsWith("/other"));
    console.log(await (await task.adopt(page)).evaluate(() => document.title));`);
  assert.match(said, /\/other/);
});

test("a page that slept in such a Desk says so when it cannot be reached again", async () => {
  const other = createServer((_, res) => res.end("<title>Still here</title>"));
  await new Promise((ok) => other.listen(0, "127.0.0.1", ok));
  await send("newSpace");
  const key = await until(() => b.ev(b.ui, "!state.tabs.some((t) => t.url) && state.space.key"));
  const address = `http://127.0.0.1:${other.address().port}/`;
  await send("navigate", address);
  await until(() => b.ev(b.ui, `state.tabs[0].title === "Still here" && !state.tabs[0].loading`));
  const page = await b.session(address);
  await send("openSpace", 0);
  await until(async () => !(await awake(page)), 10000);
  other.close();
  other.closeAllConnections();
  await send("openSpace", key);
  assert.ok(await until(() => b.ev(b.ui, `/reach/.test(state.tabs[0].title)`)));
  await send("openSpace", 0);
});

test("a page that a script opens with its last click has its size from the start", async () => {
  const said = await b.agent(`const { page } = await openTask("popup"); await page.goto("${base}/opener");
    const size = await page.evaluate(() => innerWidth + " x " + innerHeight);
    console.log(size);
    await page.click("loc=css:a");`);
  assert.match(said, /"exit":0/);
  const [size] = said.match(/\d+ x \d+/);
  const opened = await until(() => b.session(base + "/opened"));
  assert.equal(await until(() => b.ev(opened, "document.title")), size);
});

test("a page that still owes a picture rests once it is taken", async () => {
  // Until the script in its head arrives there is nothing to draw, so the picture comes long after its script has left.
  await b.agent(`const { page } = await openTask("late"); await page.goto("${base}/late", { waitUntil: "commit" });
    page.screenshot().catch(() => {}); await new Promise((ok) => setTimeout(ok, 500)); process.exit();`);
  await sleep(11000);
  arrive();
  const page = await b.session(base + "/late");
  assert.ok(await until(async () => await frames(page) > 0));
  assert.ok(await until(async () => await frames(page) === 0));
});

test("a page at rest that owes the overview a picture rests again once it is taken", async () => {
  await b.agent(`const { page } = await openTask("later"); await page.goto("${base}/later", { waitUntil: "commit" });`);
  const page = await b.session(base + "/later");
  await until(() => b.ev(page, `document.visibilityState === "hidden"`));
  await send("togglePanel");
  await sleep(5000);
  await send("togglePanel");
  arrive();
  assert.ok(await until(async () => await frames(page) > 0));
  assert.ok(await until(async () => await frames(page) === 0));
});

test("an agent's page rests once no script uses it, and is ready for the next one", async () => {
  const script = (code) => b.agent(`const { task, page } = await openTask("rest"); ${code}`);
  await script(`await page.goto("${base}/rest"); await page.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", "<button style='position:fixed;top:20px' onclick='clicks++'>Go</button>");
    window.clicks = 0;
    scrollTo(0, 700);
  });`);
  const page = await b.session(base + "/rest");
  const is = (state) => b.ev(page, `document.visibilityState === "${state}"`);
  const size = await b.ev(page, "[innerWidth, innerHeight]");
  assert.ok(await frames(page) > 0);
  await sleep(6000);
  await script(`await page.title(); await task.ask({ question: "Which one?", options: ["A", "B"], timeout: 500 });`);
  await sleep(6000);
  assert.ok(await is("visible"), "the wait begins again with every script");
  // The question still waits for the user, but no script uses the page.
  await until(() => is("hidden"));
  assert.equal(await frames(page), 0);

  const { id } = [...b.state.spaces.values()].find((s) => s.name === "rest");
  await send("togglePanel");
  const picture = await until(() => b.state.thumbs.get(id));
  await sleep(6000);
  assert.ok(await is("hidden"), "a picture for the overview does not wake it for good");
  assert.equal(b.state.thumbs.get(id), picture, "and the next one can wait");
  await send("togglePanel");

  await script(`await page.click("loc=css:button");`);
  assert.ok(await is("visible"));
  assert.deepEqual(await b.ev(page, "[clicks, scrollY, innerWidth, innerHeight]"), [1, 700, ...size]);
});
