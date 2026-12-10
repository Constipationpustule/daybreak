// Walks the Electron build, window hidden, through the main flow and saves pictures of its interface.
// Run: node test/shell-look.mjs <output folder> [site for the agent] [site for the user]
const { launch, sleep } = await import("./harness.mjs");
const OUT = process.argv[2];
const SITE = process.argv[3] || "https://example.com/";
const MINE = process.argv[4] || "https://www.iana.org/help/example-domains";
const { state, agent, ev, shot: take, ui, bar, close } = await launch({
  out: OUT,
  log: (...a) => console.log("  core:", ...a),
});
const shot = async (sid, file) => console.log((await take(sid, file)) ? "saved" : "NO PICTURE", file);
const say = (k, v) => console.log(k, typeof v === "string" ? v : JSON.stringify(v));
const view = () =>
  ev(
    ui,
    `JSON.stringify({cls:document.body.className.trim(),tabs:[...document.querySelectorAll('.tab span')].map(e=>e.textContent),url:document.querySelector('#url').value,chip:document.querySelector('#chip').hidden?null:document.querySelector('#chip').textContent,panel:!document.querySelector('#panel').hidden,cards:[...document.querySelectorAll('.card .name')].map(e=>e.textContent),count:document.querySelector('#count').textContent})`,
  );
const click = (sel) => ev(ui, `document.querySelector(${JSON.stringify(sel)}).click()`);

await ev(
  ui,
  `(document.querySelector('#url').value=${JSON.stringify(MINE)}, document.querySelector('#address').requestSubmit())`,
);
await sleep(3500);
say("home", await view());
await shot(ui, "1-home.png");
say(
  "agent run",
  (await agent(
    `const t=await taskSpace('expedia jfk mia flight search june 12 2026'); const p=t.page('p1'); await p.goto('${SITE}'); console.log('title', await p.title()); const s=await p.snapshot(); console.log('snapshot', JSON.stringify(s).length); await p.screenshot({path:'${OUT}/agent-own.png'}); console.log('tabs', JSON.stringify((await t.tabs()).map(x=>x.url)))`,
  )).replace(/\n/g, " ").slice(0, 600),
);
await sleep(800);
say("still home", await view());
await click("#spaceBtn");
await sleep(4500);
say("panel", await view());
await shot(ui, "2-panel.png");
await ev(ui, `[...document.querySelectorAll('.card')].find(c=>c.classList.contains('agent')).click()`);
await sleep(1200);
say("agent space", await view());
await shot(ui, "3-agent-space.png");
await shot(bar, "4-bar-agent.png");
say(
  "bar",
  await ev(bar, `document.querySelector('#who').textContent+' / '+document.querySelector('#toggle').textContent`),
);
await ev(bar, `document.querySelector('#toggle').click()`);
await sleep(700);
say("after take over", [...state.spaces.values()].map((s) => s.name.slice(0, 12) + ":" + s.ownership));
say("view", await view());
await shot(bar, "5-bar-user.png");
say(
  "agent while user in control",
  (await agent(
    `const t=await taskSpace('expedia jfk mia flight search june 12 2026'); console.log(await t.page('p1').title())`,
  )).replace(/\n/g, " ").slice(0, 200),
);
await ev(bar, `document.querySelector('#toggle').click()`);
await sleep(500);
await click("#spaceBtn");
await sleep(600);
await click(".card.add");
await sleep(1500);
say("after +", await view());
say("spaces", [...state.spaces.values()].map((s) => s.name.slice(0, 12) + ":" + s.ownership));
await ev(ui, `browser.send('addProfile','Work')`);
await sleep(300);
say(
  "more",
  (await agent(
    `const a=await taskSpace('compare laptop prices',{profileId:'Work'}); await a.page('p1').goto('https://www.wikipedia.org/'); await (await a.newPage()).goto('${SITE}'); await (await a.newPage()).goto('${MINE}');
  const b=await taskSpace('read the docs'); await b.page('p1').goto('https://developer.mozilla.org/en-US/'); await b.handOff(); const c=await taskSpace('weekly report'); await c.page('p1').goto('https://www.iana.org/'); await c.finish({keep:"all"}); console.log('ok')`,
  )).replace(/\n/g, " ").slice(0, 200),
);
say("spaces", [...state.spaces.values()].map((s) => s.name.slice(0, 12) + ":" + s.ownership + ":" + s.locked));
await click("#spaceBtn");
await sleep(5000);
await shot(ui, "6-panel-3.png");
await click("#pfilter");
await sleep(250);
await click("#manage");
await sleep(500);
await shot(ui, "7-profiles.png");
await click("#sheetDone");
await ev(
  ui,
  `[...document.querySelectorAll('.card')].find(c=>c.classList.contains('agent')).querySelector('.close').click()`,
);
await sleep(1500);
say("after close", await view());
await close();
process.exit(0);
