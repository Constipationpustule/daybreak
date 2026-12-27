// The introduction, opened from Settings as after an install: its keys, what moves in, and where it ends.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, until } from "./harness.mjs";

// Another browser of our own making: one profile with a bookmark.
const root = mkdtempSync(join(tmpdir(), "daybreak-welcome-")), chrome = join(root, "Google", "Chrome");
mkdirSync(join(chrome, "Default"), { recursive: true });
writeFileSync(join(chrome, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Work" } } } }));
writeFileSync(
  join(chrome, "Default", "Bookmarks"),
  JSON.stringify({
    roots: { bookmark_bar: { children: [{ type: "url", name: "Marked", url: "http://marked.test/" }] } },
  }),
);

let b, settings, page;
const see = (expression) => b.ev(page, expression);
const act = (name) => until(() => see(`document.body.dataset.act === ${JSON.stringify(name)}`), 4000);
/** The same tab has gone on to the start page, though nothing is drawn while its window is hidden. */
const ended = () => until(() => see(`location.pathname.endsWith("/ui/newtab.html")`), 6000);
const press = async (key) => {
  const text = key === "Enter" ? "\r" : undefined;
  const code = { Enter: 13, Tab: 9, ArrowLeft: 37, ArrowRight: 39 }[key];
  const event = { key, code: key, windowsVirtualKeyCode: code };
  await b.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", text, ...event }, page);
  await b.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...event }, page);
};
/** Opens it as somebody would, and waits for the blind. */
async function open() {
  await b.ev(settings, `settings.run("showIntro").then(() => true)`);
  page = await until(() => b.session("/ui/welcome.html"));
  await until(() => see(`!!document.querySelector("section.on")`));
}
const closeTab = () => b.ev(b.ui, `browser.send("closeTab")`);

before(async () => {
  b = await launch({ out: root, env: { DAYBREAK_IMPORT_ROOT: root, DAYBREAK_IMPORT_KEY: "test-key" } });
  await b.ev(b.ui, `browser.send("settings")`);
  settings = await until(() => b.session("/ui/settings.html"));
  await until(() => b.ev(settings, `settings.set("lang", "en").then(() => true)`));
});
after(() => b.close());

test("the keyboard alone goes through all of it, and back", async () => {
  await open();
  await b.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, page);
  assert.equal(await see("document.body.classList.contains('raised')"), false);
  await press("Enter");
  await until(() => see("document.body.classList.contains('raised')"));
  await press("ArrowRight");
  await act("move");
  await press("ArrowRight");
  await act("desk");
  // Everything there is to press on this act can be reached with Tab, and nothing of the others.
  const reached = [];
  for (let i = 0; i < 12; i++) {
    await press("Tab");
    reached.push(await see("document.activeElement.id || document.activeElement.parentElement?.id"));
  }
  for (const id of ["toggle", "skip", "next", "back", "dots"]) assert.ok(reached.includes(id), `${id} in ${reached}`);
  assert.ok(!reached.includes("cord"), "the blind is up");
  await press("ArrowLeft");
  await act("move");
  await press("ArrowRight");
  await press("ArrowRight");
  await press("ArrowRight");
  await act("ask");
  assert.equal(await see("byId('skip').hidden"), true);
  await see("byId('later').focus()");
  await press("Enter");
  await ended();
  await closeTab();
});

test("the page is taken over, confirmed and handed back", async () => {
  await open();
  await see("go(2)");
  assert.equal(await see("part('confirm').disabled"), true, "only whoever is in control can press it");
  await see("part('toggle').click()");
  await see("part('confirm').click()");
  await see("part('toggle').click()");
  assert.equal(await see("deskArt.dataset.who + ' ' + part('confirm').textContent"), "agent Booked");
  await closeTab();
});

test("bookmarks move in, and the start page it ends on has them", async () => {
  await open();
  await see("go(1)");
  assert.equal(await see("document.querySelector('.row b').textContent"), "Chrome");
  await see("byId('next').click()");
  await until(() => see("move.step === 'done'"));
  assert.match(await see("document.querySelector('.got').textContent"), /1Bookmarks/);
  await see("byId('skip').click()");
  await act("ask");
  await see("byId('next').click()");
  await ended();
  await until(() => see(`document.querySelector("#marks")?.textContent.includes("marked.test")`));
  assert.equal(await see("typeof intro"), "undefined", "the page after it can ask for nothing");
  await closeTab();
});

test("with less motion nothing is on its way, and without another browser nothing is offered", async () => {
  renameSync(chrome, chrome + " gone");
  await b.ev(settings, `settings.set("still", true).then(() => true)`);
  await open();
  assert.equal(await see("acts.map((one) => one.name).join()"), "open,desk,limits,ask");
  await see("byId('cord').click()");
  assert.equal(await see("document.getAnimations().length"), 0);
  assert.equal(await see("getComputedStyle(document.querySelector('#rise b')).translate"), "none");
  await see("byId('skip').click(); byId('later').click()");
  await ended();
});
