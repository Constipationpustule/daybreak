// Saves frame-by-frame pictures of the overview's animations, and reports any that do not settle.
// Run: node test/motion-look.mjs <output folder>
const { launch, sleep } = await import("./harness.mjs");
const OUT = process.argv[2];
const SITE = "https://example.com/";
const MINE = "https://www.iana.org/help/example-domains";
const { agent, ev, shot: take, ui, bar, close } = await launch({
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
const frames = async (name, ms) => {
  for (const t of ms) {
    await sleep(t);
    await shot(ui, `${name}-${String(t).padStart(3, "0")}.png`);
  }
};
const stuck = () =>
  ev(
    ui,
    `JSON.stringify({leaving:document.querySelectorAll('.leaving').length,ghost:document.querySelectorAll('.flying').length,anims:document.getAnimations().filter(a=>a.playState==='running'&&!(a.effect?.getTiming().iterations===Infinity)).length,cards:[...document.querySelectorAll('.card')].filter(c=>!c.hidden).map(c=>getComputedStyle(c).opacity+'/'+getComputedStyle(c).transform).join(' '),panelOpacity:getComputedStyle(document.querySelector('#panel')).opacity,hidden:document.querySelector('#panel').hidden})`,
  );
await ev(
  ui,
  `(document.querySelector('#url').value=${JSON.stringify(MINE)}, document.querySelector('#address').requestSubmit())`,
);
await sleep(3000);
await ev(ui, `browser.send('addProfile','Work')`);
say(
  "setup",
  (await agent(
    `const a=await taskSpace('compare laptop prices',{profileId:'Work'}); await a.page('p1').goto('https://www.wikipedia.org/'); await (await a.newPage()).goto('${SITE}');
  const b=await taskSpace('read the docs'); await b.page('p1').goto('https://www.iana.org/'); await b.handOff(); const c=await taskSpace('weekly report'); await c.page('p1').goto('${SITE}'); console.log('ok')`,
  )).replace(/\n/g, " ").slice(0, 160),
);
await click("#spaceBtn");
await sleep(3500);
await click("#spaceBtn");
await sleep(600); // thumbnails exist now
click("#spaceBtn");
await frames("a-open", [60, 90, 120, 400]);
await sleep(900);
say("open settled", await stuck());
ev(ui, `document.querySelector('#filters .seg.agent').click()`);
await frames("b-filter", [80, 120, 400]);
say("filter settled", await stuck());
ev(ui, `document.querySelector('#filters .seg').click()`);
await sleep(700);
ev(ui, `(()=>{const k=state.panel.cards.map(c=>c.key); k.push(k.shift()); send('reorder',k)})()`);
await frames("c-reorder", [90, 120, 500]);
say("reorder settled", await stuck());
ev(
  ui,
  `[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent==='weekly report').querySelector('.close').click()`,
);
await frames("d-close", [120, 150, 600]);
say("close settled", await stuck());
await click("#pfilter");
await sleep(250);
await shot(ui, "e-menu.png");
click("#manage");
await frames("e-sheet", [70, 400]);
click("#sheetDone");
await frames("e-sheet-out", [70, 400]);
say("sheet settled", await stuck());
click("#boardBtn");
await frames("f-leave", [70, 70, 400]);
say("leave settled", await stuck());
await click("#spaceBtn");
await sleep(1200);
await shot(ui, "f-board.png");
ev(
  ui,
  `[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent==='compare laptop prices').querySelector('.thumb').click()`,
);
await frames("g-grow", [70, 90, 90, 600]);
say("grow settled", await stuck());
say("view", await view());
await shot(ui, "g-space.png");
click("#newTab");
await frames("h-tab-in", [80, 400]);
const tabs = JSON.parse(await view()).tabs.length;
ev(ui, `document.querySelector('.tab.on .x').click()`);
await frames("h-tab-out", [90, 500]);
say("tabs", tabs + " -> " + JSON.parse(await view()).tabs.length);
say("tab settled", await stuck());
await shot(bar, "i-bar.png");
await close();
process.exit(0);
