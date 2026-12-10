// Drives the Electron build with its window hidden through what a person does in the toolbar and the overview (address
// suggestions, find in page, tabs, downloads, the control bar), checks each, and saves pictures of the interface.
// Run: node test/feature-look.mjs <output folder>
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
const { launch, sleep } = await import("./harness.mjs");
const OUT = process.argv[2] || mkdtempSync(join(tmpdir(), "daybreak-feature-"));
const DOWN = mkdtempSync(join(tmpdir(), "daybreak-down-"));
const site = http.createServer((q, r) => {
  if (q.url === "/file.bin") {
    r.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-disposition": "attachment; filename=daybreak-test.bin",
    });
    return r.end(Buffer.alloc(300000));
  }
  r.writeHead(200, { "content-type": "text/html" });
  r.end(
    `<title>${
      q.url.slice(1) || "home"
    }</title><body style="font:16px system-ui;padding:40px"><h1>${q.url}</h1><p>alpha beta alpha gamma alpha</p>`,
  );
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const HOST = `127.0.0.1:${site.address().port}`, base = `http://${HOST}`;
const { state, agent, session, ev, shot, ui, bar, close } = await launch({
  out: OUT,
  env: { DAYBREAK_DOWNLOADS: DOWN },
});
let passed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    passed++;
    console.log("ok  ", name);
  } catch (e) {
    console.log("FAIL", name, "\n     ", e.message.split("\n").filter(Boolean).slice(0, 5).join(" | "));
    process.exitCode = 1;
  }
};
const go = async (text) => {
  await ev(
    ui,
    `(document.querySelector('#url').value=${
      JSON.stringify(text)
    }, document.querySelector('#address').requestSubmit())`,
  );
  await sleep(700);
};
const type = async (text) => {
  await ev(
    ui,
    `(()=>{const u=document.querySelector('#url'); u.focus(); u.value=${
      JSON.stringify(text)
    }; u.setSelectionRange(u.value.length,u.value.length); u.dispatchEvent(new Event('input'));})()`,
  );
  await sleep(350);
};
const tabs = () => ev(ui, `state.tabs.map(t=>t.title).join('|')`);
const active = () => ev(ui, `state.tabs.find(t=>t.id===state.active).title`);

await go(base + "/alpha-page");
await ev(ui, `browser.send('newTab')`);
await sleep(500);
await go(base + "/beta-page");
await ev(ui, `browser.send('newTab')`);
await sleep(500);
await go(base + "/gamma-page");
await check("three tabs open in order", async () => assert.equal(await tabs(), "alpha-page|beta-page|gamma-page"));
await check("a tab can be moved along the strip", async () => {
  await ev(ui, `browser.send('moveTab',{id:state.tabs[2].id,index:0})`);
  await sleep(300);
  assert.equal(await tabs(), "gamma-page|alpha-page|beta-page");
});
await check(
  "typing in the address field suggests an open tab and pages from history, drawn over the page",
  async () => {
    await type("beta");
    const rows = await ev(
      ui,
      `[...document.querySelectorAll('#omni .sug')].map(r=>r.querySelector('.st').textContent+'/'+r.querySelector('.tag').textContent).join('|')`,
    );
    assert.equal(await ev(ui, `document.querySelector('#omni').hidden`), false);
    assert.match(rows, /^beta\/Search Bing\|beta-page\/Switch to tab/);
    assert.equal(
      await ev(ui, `state.over && document.body.classList.contains('over')`),
      true,
      "our page is the top layer while suggestions show",
    );
    await shot(ui, "f1-suggestions.png");
  },
);
await check("choosing an open tab switches to it instead of loading the page again", async () => {
  await ev(
    ui,
    `document.querySelectorAll('#omni .sug')[1].dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))`,
  );
  await sleep(500);
  assert.equal(await active(), "beta-page");
  assert.equal((await tabs()).split("|").length, 3);
  assert.equal(await ev(ui, `document.querySelector('#omni').hidden && !state.over`), true, "the page is back on top");
});
await check("the address finishes itself from history, and Enter goes there", async () => {
  await type(HOST.slice(0, 5));
  assert.equal(await ev(ui, `document.querySelector('#url').value`), HOST);
  assert.equal(await ev(ui, `document.querySelector('#url').selectionStart`), 5);
  await ev(ui, `document.querySelector('#address').requestSubmit()`);
  await sleep(800);
  assert.equal(await active(), "home");
});
await check("find in page counts matches and steps through them", async () => {
  await ev(ui, `findOpen()`);
  await ev(
    ui,
    `(()=>{const q=document.querySelector('#findQ'); q.value='alpha'; q.dispatchEvent(new Event('input'));})()`,
  );
  await sleep(600);
  assert.equal(await ev(ui, `document.querySelector('#findN').textContent`), "1/3");
  await ev(ui, `document.querySelector('#findNext').click()`);
  await sleep(400);
  assert.equal(await ev(ui, `document.querySelector('#findN').textContent`), "2/3");
  await shot(ui, "f2-find.png");
  await ev(ui, `document.querySelector('#findX').click()`);
  assert.equal(await ev(ui, `document.querySelector('#find').hidden`), true);
});
await check("a closed tab comes back where it was", async () => {
  await ev(ui, `browser.send('closeTab', state.tabs[0].id)`);
  await sleep(400);
  assert.equal(await tabs(), "alpha-page|home");
  await ev(ui, `browser.send('reopenTab')`);
  await sleep(900);
  assert.equal(await tabs(), "gamma-page|alpha-page|home");
});
await check("a download shows in the toolbar and lands in the downloads folder", async () => {
  await go(base + "/file.bin");
  await sleep(900);
  assert.equal(await ev(ui, `state.downloads.map(d=>d.name+':'+d.state).join()`), "daybreak-test.bin:done");
  assert.ok(existsSync(join(DOWN, "daybreak-test.bin")));
  await ev(ui, `document.querySelector('#dl').click()`);
  await sleep(300);
  assert.match(await ev(ui, `document.querySelector('#dlMenu .ds').textContent`), /Show in Finder/);
  await shot(ui, "f3-downloads.png");
  await ev(ui, `document.querySelector('#dl').click()`);
});
await check(
  "⌘D bookmarks the page: the star fills, and the page is offered on the start page and in suggestions",
  async () => {
    await ev(ui, `browser.send('bookmark')`);
    await sleep(300);
    assert.equal(await ev(ui, `state.starred && document.querySelector('#star').classList.contains('on')`), true);
    await type("gamma");
    assert.match(
      await ev(ui, `[...document.querySelectorAll('#omni .sug .tag')].map(t=>t.textContent).join('|')`),
      /Bookmark/,
    );
    await ev(ui, `document.querySelector('#url').blur()`);
  },
);
await check("the history page lists what was visited, and can be cleared", async () => {
  await ev(ui, `browser.send('history')`);
  await sleep(900);
  assert.equal(await active(), "History");
  assert.equal(await ev(ui, `document.querySelector('#url').value`), "", "its own address is not shown");
  let h = await session("/ui/history.html");
  assert.ok((await ev(h, `document.querySelectorAll('a.row').length`)) >= 3);
  await shot(h, "f6-history.png");
  await ev(h, `location.hash = '#!clear'`);
  await sleep(900);
  h = await session("/ui/history.html");
  assert.equal(await ev(h, `document.querySelectorAll('a.row').length`), 0);
  await ev(ui, `browser.send('closeTab')`);
  await sleep(400);
});
await check("a site that wants to send notifications has to ask, and Block is remembered", async () => {
  await go(base + "/asks");
  const pg = await session(base + "/asks");
  await ev(pg, `(Notification.requestPermission().then(r => (window.answer = r)), 1)`);
  await sleep(500);
  assert.equal(await ev(ui, `state.ask && state.ask.what`), "notifications");
  assert.equal(await ev(ui, `!document.querySelector('#ask').hidden && state.over`), true);
  await shot(ui, "f7-ask.png");
  await ev(ui, `document.querySelector('#ask .pill.ghost').click()`);
  await sleep(600);
  assert.equal(await ev(pg, `Notification.permission`), "denied");
  assert.equal(await ev(ui, `state.ask`), null);
  await ev(pg, `(Notification.requestPermission().then(r => (window.again = r)), 1)`);
  await sleep(300);
  assert.equal(await ev(pg, `Notification.permission`), "denied");
  assert.equal(await ev(ui, `state.ask`), null);
});
await check("a page that cannot be reached is explained, with its address still in the field", async () => {
  await go("http://127.0.0.1:1/nowhere");
  await sleep(900);
  assert.equal(await active(), "Can’t reach this page");
  assert.equal(await ev(ui, `document.querySelector('#url').value`), "http://127.0.0.1:1/nowhere");
  await shot(await session("/ui/error.html"), "f8-error.png");
  await go(base + "/back-again");
  assert.equal(await active(), "back-again");
});
let st; // the settings page
await check("Settings open in a tab of their own, and only that tab can change them", async () => {
  await ev(ui, `browser.send('settings')`);
  await sleep(1200);
  assert.equal(await active(), "Settings");
  assert.equal(await ev(ui, `document.querySelector('#url').value`), "", "its own address is not shown");
  st = await session("/ui/settings.html");
  assert.equal(await ev(st, `typeof window.settings.set`), "function");
  assert.equal(
    await ev(st, `[...document.querySelectorAll('section h2')].map(h=>h.textContent).join('|')`),
    "General|Appearance|Downloads|Privacy and security|Profiles|Agents|Keyboard shortcuts|About",
  );
  assert.equal(
    await ev(await session(base + "/back-again"), `typeof window.settings`),
    "undefined",
    "a website gets nothing",
  );
  await shot(st, "f9-settings.png");
});
await check("an agent can never be handed the settings tab", async () => {
  const br = await session("/shell/bridge.html");
  const id = await ev(ui, `state.tabs.find(t=>t.title==='Settings').id`);
  assert.match(await ev(br, `self.spaces.adopt(${id}).then(()=>'given', e=>'refused: '+e.message)`), /^refused/);
});
await check("typing an address on the settings tab opens it beside it, never in it", async () => {
  const before = (await tabs()).split("|").length;
  await ev(ui, `browser.send('navigate', ${JSON.stringify(base + "/typed")})`);
  await sleep(900);
  assert.equal((await tabs()).split("|").length, before + 1);
  assert.equal(await ev(st, `location.pathname.endsWith('/settings.html')`), true);
  await ev(ui, `browser.send('settings')`);
  await sleep(500);
});
await check("Settings change the search engine, and the address field uses it", async () => {
  await ev(st, `settings.set('engine','Google')`);
  await sleep(300);
  assert.equal(await ev(ui, `state.engine`), "Google");
  await type("cats and dogs");
  assert.equal(await ev(ui, `document.querySelector('#omni .sug .tag').textContent`), "Search Google");
  await ev(ui, `document.querySelector('#url').blur()`);
  await ev(st, `settings.set('engine','Bing')`);
  await sleep(200);
});
await check("Settings refuse a value that is not one of the choices", async () => {
  assert.match(await ev(st, `settings.set('theme','neon').then(()=>'took it', e=>'refused')`), /refused/);
  assert.match(await ev(st, `settings.set('nonsense',1).then(()=>'took it', e=>'refused')`), /refused/);
});
await check("in Chinese, the browser says everything in Chinese; and back in English", async () => {
  await ev(st, `settings.set('lang','zh-CN')`);
  await sleep(1600);
  assert.equal(await ev(ui, `document.querySelector('#url').placeholder`), "搜索或输入网址");
  assert.equal(await ev(ui, `document.querySelector('#spaceBtn').title`), "工作台总览 (⌥S)");
  st = await session("/ui/settings.html");
  assert.equal(await ev(st, `document.querySelector('aside h1').textContent`), "设置");
  await shot(st, "f10-settings-zh.png");
  await ev(st, `settings.set('lang','en')`);
  await sleep(1600);
  assert.equal(await ev(ui, `document.querySelector('#url').placeholder`), "Search or enter address");
  st = await session("/ui/settings.html");
});
await check("clearing browsing history in Settings empties the history page", async () => {
  await ev(st, `settings.run('clearData', { profile: 'Default', history: true })`);
  await sleep(300);
  await ev(ui, `browser.send('history')`);
  await sleep(900);
  assert.equal(await ev(await session("/ui/history.html"), `document.querySelectorAll('a.row').length`), 0);
  await ev(ui, `browser.send('closeTab')`);
  await sleep(300);
});
await agent(
  `const t=await taskSpace('expedia jfk mia flight search june 12 2026'); await t.page('p1').goto('${base}/agent-page'); const b=await taskSpace('read the docs'); await b.page('p1').goto('${base}/docs'); await b.handOff();`,
);
await check("the overview is just the Desks when there are few, with the agents at work counted", async () => {
  await ev(ui, `document.querySelector('#spaceBtn').click()`);
  await sleep(2500);
  assert.equal(await ev(ui, `document.querySelector('#panel').classList.contains('few')`), true);
  assert.equal(
    await ev(ui, `document.querySelector('#busy').hidden ? '' : document.querySelector('#busy b').textContent`),
    "1",
  );
  assert.equal(await ev(ui, `document.querySelector('.card.agent .cbar .ct').textContent`), "Agent is in control");
  assert.equal(await ev(ui, `document.querySelectorAll('#attention li').length`), 1);
  await shot(ui, "f4-overview.png");
});
await check("a Desk can be taken over from its card", async () => {
  await ev(ui, `document.querySelector('.card.agent .cb').click()`);
  await sleep(900);
  const s = [...state.spaces.values()].find((s) => s.name.startsWith("expedia"));
  assert.equal(s.ownership, "agentDelegatedToUser");
  assert.equal(
    await ev(
      ui,
      `[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent.startsWith('expedia')).querySelector('.cb').textContent`,
    ),
    "Return to agent",
  );
});
await check("the control bar moves where it is dragged, and goes back on a double-click", async () => {
  await ev(
    ui,
    `[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent.startsWith('expedia')).click()`,
  );
  await sleep(900);
  await shot(bar, "f5-bar.png");
  await ev(bar, `(browser.send('barDrag',{start:true}), browser.send('barDrag',{dx:-240,dy:-160,end:true}))`);
  await sleep(300);
  assert.equal(await ev(bar, `document.querySelector('#bar').dataset.moved`), "1");
  await ev(bar, `document.querySelector('#grip').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  await sleep(300);
  assert.equal(await ev(bar, `document.querySelector('#bar').dataset.moved`), "");
});
console.log(`${passed} checks passed; pictures in ${OUT}`);
await close();
site.close();
process.exit(process.exitCode || 0);
