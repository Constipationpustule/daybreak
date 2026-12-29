// Saving energy: when it begins, which of the user's tabs are paused, and that they go on where they stopped.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { launch, sleep, until } from "./harness.mjs";

const site = createServer((req, res) => {
  if (req.url.startsWith("/tick")) return setTimeout(() => res.end(), 20);
  res.setHeader("content-type", "text/html");
  // It never rests: each answer leads to the next question, which no slowing of timers holds up.
  res.end(`<title>${req.url}</title><input id=field><script>
    let ticks = 0;
    (async () => { for (;; ticks++) await fetch("/tick?" + location.pathname); })();
  </script>`);
});
const asked = {};
site.prependListener("request", ({ url }) => asked[url] = (asked[url] ?? 0) + 1);
/** Whether the page still runs. */
const runs = async (path) => {
  const before = asked["/tick?" + path];
  await sleep(500);
  return asked["/tick?" + path] > before;
};
let b, base, settings;
const send = (name, arg) => b.ev(b.ui, `browser.send(${JSON.stringify(name)}, ${JSON.stringify(arg ?? null)})`);
const set = (value) => b.ev(settings, `settings.set("saver", ${JSON.stringify(value)}).then(() => true)`);
const leaf = (on) => until(() => b.ev(b.ui, `document.querySelector("#saver").hidden === ${!on}`), 4000);
const open = async (path) => {
  await send("newTab");
  await until(() => b.ev(b.ui, `state.tabs.find((t) => t.id === state.active)?.url === ""`));
  await send("navigate", base + path);
  await until(() => asked["/tick?" + path] > 2);
  return b.session(base + path);
};
const choose = (path) => b.ev(b.ui, `browser.send("selectTab", state.tabs.find((t) => t.url.endsWith("${path}")).id)`);

before(async () => {
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${site.address().port}`;
  b = await launch({ out: tmpdir(), env: { DAYBREAK_SLEEP_AFTER: "12000", DAYBREAK_ON_BATTERY: "1" } });
  await send("settings");
  settings = await until(() => b.session("/ui/settings.html"));
  await until(() => b.ev(settings, "settings.set('sleepTabs', false).then(() => true)"));
  await send("battery", 1); // whatever this Mac's own says
});
after(async () => {
  await b.close();
  site.close();
});

/** A tab left long enough to be paused, if anything is. */
const leave = async () => {
  await choose("/front");
  await sleep(2500);
};

test("a tab in the background is paused, and goes on where it stopped", async () => {
  const page = await open("/left");
  await b.ev(page, "field.value = 'half a sentence'");
  await b.agent(`const desk = await taskSpace("work"); await desk.page("p1").goto("${base}/agent");`);
  await open("/front");
  await leave();
  assert.ok(await runs("/left"), "nothing is paused while the battery is full");
  await send("battery", 0.15);
  await leaf(true);
  await until(async () => !(await runs("/left")), 8000);
  assert.ok(await runs("/front") && await runs("/agent"), "the page in front goes on, and so does an agent's");
  await choose("/left");
  assert.ok(await until(() => runs("/left"), 4000));
  assert.equal(await b.ev(page, "field.value"), "half a sentence");
});

test("paused tabs go on once energy is no longer saved", async () => {
  await leave();
  await until(async () => !(await runs("/left")), 8000);
  await set("off");
  assert.ok(await until(() => runs("/left"), 4000));
  await set("low");
  await until(async () => !(await runs("/left")), 8000);
});

test("it begins at 20%, or whenever Settings say so, and stops for now when it is told to", async () => {
  await send("battery", 0.21);
  await leaf(false);
  await send("battery", 0.2);
  await leaf(true);
  await send("battery", 0.9);
  await leaf(false);
  await set("unplugged");
  await leaf(true);
  await b.ev(b.ui, `document.querySelector("#saver").click(); document.querySelector("#saverRefuse").click()`);
  await leaf(false);
  await set("low");
  await send("battery", 0.1);
  await leaf(true);
});
