// The user's tabs after a restart: only the one in front has a page, the others get theirs when they are chosen.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, until } from "./harness.mjs";

const asked = [];
const site = createServer(({ url }, res) => {
  if (url !== "/favicon.ico") asked.push(url);
  res.setHeader("content-type", "text/html");
  res.end(`<title>Loaded ${url}</title>`);
});
let b, base;
const send = (name, arg) => b.ev(b.ui, `browser.send(${JSON.stringify(name)}, ${arg})`);
const titles = () => b.ev(b.ui, "state.tabs.map((t) => t.title).join()");
const inFront = (title) =>
  until(() => b.ev(b.ui, `state.tabs.find((t) => t.id === state.active).title === "${title}"`));
/** The addresses of the pages there are, whatever the tab strip says. */
const pages = async () =>
  (await b.cdp.send("Target.getTargets")).targetInfos.map(({ url }) => url).filter((url) => url.startsWith(base))
    .map((url) => url.slice(base.length)).sort().join();

before(async () => {
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${site.address().port}`;
  const profile = join(process.env.DAYBREAK_HOME, "electron-profile");
  mkdirSync(profile, { recursive: true });
  const names = ["one", "two", "three", "four", "five"];
  const saved = { urls: names.map((name) => `${base}/${name}`), titles: names, active: 2 };
  writeFileSync(join(profile, "tabs.json"), JSON.stringify(saved));
  b = await launch({ out: tmpdir() });
});
after(async () => {
  await b.close();
  site.close();
});

test("only the tab that was in front has its page", async () => {
  await inFront("Loaded /three");
  assert.equal(await titles(), "one,two,Loaded /three,four,five");
  assert.deepEqual(asked, ["/three"]);
  assert.equal((await b.cdp.send("Target.getTargets")).targetInfos.filter(({ url }) => !url).length, 0);
});

test("another loads when it is chosen, or comes to the front because its neighbour closes", async () => {
  await send("selectTab", "state.tabs[1].id");
  await inFront("Loaded /two");
  await send("closeTab", "state.active");
  await inFront("Loaded /three");
  await send("closeTab", "state.active");
  await inFront("Loaded /four");
  assert.deepEqual(asked, ["/three", "/two", "/four"]);
  assert.equal(await pages(), "/four");
});

test("one that never had a page closes, alone or with all the others", async () => {
  await send("closeTab", "state.tabs[0].id");
  await until(async () => await titles() === "Loaded /four,five");
  await send("reopenTab");
  await inFront("Loaded /one");
  await send("closeOthers", "state.tabs.at(-1).id");
  await inFront("Loaded /five");
  await until(async () => await pages() === "/five");
  assert.deepEqual(asked.slice(3), ["/one", "/five"]);
});
