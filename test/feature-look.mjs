// Drives the Electron build with its window hidden through what a person does in the toolbar and the overview (address
// suggestions, find in page, tabs, downloads, the control bar), checks each, and saves pictures of the interface.
// Run: node test/feature-look.mjs <output folder>
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
const { launch, sleep, until } = await import("./harness.mjs");
const OUT = process.argv[2] || mkdtempSync(join(tmpdir(), "daybreak-feature-"));
const DOWN = mkdtempSync(join(tmpdir(), "daybreak-down-"));
// A Chrome of our own making, as it keeps its files: one profile with a login cookie, a bookmark, some history, and an
// extension that marks every page it runs in.
const CHROME = mkdtempSync(join(tmpdir(), "daybreak-chrome-"));
function fakeChrome(host) {
  const root = join(CHROME, "Google", "Chrome"), prof = join(root, "Default");
  mkdirSync(join(prof, "Extensions", "a".repeat(32), "1.0"), { recursive: true });
  writeFileSync(join(root, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Work" } } } }));
  writeFileSync(
    join(prof, "Bookmarks"),
    JSON.stringify({
      roots: { bookmark_bar: { children: [{ type: "url", name: "Marked", url: `http://${host}/marked` }] } },
    }),
  );
  const t = (ms) => (ms + 11644473600000) * 1000;
  const h = new DatabaseSync(join(prof, "History"));
  h.exec("CREATE TABLE urls (url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER, hidden INTEGER)");
  for (const [u, n] of [["/often", 9], ["/once", 1]]) {
    h.prepare("INSERT INTO urls VALUES (?, ?, ?, ?, 0)").run(`http://${host}${u}`, u, n, t(Date.now() - 1000));
  }
  h.close();
  const c = new DatabaseSync(join(prof, "Cookies"));
  c.exec(`CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24');
    CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT,
      expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, samesite INTEGER, has_expires INTEGER)`);
  const key = pbkdf2Sync("test-key", "saltysalt", 1003, 16, "sha1");
  const enc = (v) => {
    const e = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
    const plain = Buffer.concat([createHash("sha256").update(host.split(":")[0]).digest(), Buffer.from(v)]);
    return Buffer.concat([Buffer.from("v10"), e.update(plain), e.final()]);
  };
  const add = c.prepare("INSERT INTO cookies VALUES (?, '', ?, '', ?, '/', ?, 0, 0, 1, 1)");
  add.run(host.split(":")[0], "imported", enc("yes"), t(Date.now() + 864e5));
  add.run(host.split(":")[0], "stale", enc("old"), t(Date.now() - 864e5));
  c.close();
  const ext = join(prof, "Extensions", "a".repeat(32), "1.0");
  writeFileSync(
    join(ext, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Page Marker",
      version: "1.0",
      action: { default_popup: "popup.html" },
      content_scripts: [{ matches: ["<all_urls>"], js: ["mark.js"], run_at: "document_end" }],
    }),
  );
  writeFileSync(join(ext, "mark.js"), "document.documentElement.dataset.marked = 'yes';");
  writeFileSync(join(ext, "popup.html"), "<p style='width:200px'>Page Marker</p>");
}
let pendingPreview;
const site = http.createServer((q, r) => {
  if (q.url === "/delayed-preview") {
    pendingPreview = r;
    return;
  }
  if (q.url === "/file.bin") {
    r.writeHead(200, {
      "content-type": "application/octet-stream",
      "content-disposition": "attachment; filename=daybreak-test.bin",
    });
    return r.end(Buffer.alloc(300000));
  }
  if (q.url === "/setcookie") {
    r.writeHead(200, { "content-type": "text/html", "set-cookie": "seen=1; Max-Age=3600; Path=/" });
    return r.end("<title>set</title>");
  }
  if (q.url === "/accept-language") {
    r.writeHead(200, { "content-type": "text/plain" });
    return r.end(q.headers["accept-language"] || "");
  }
  if (q.url.startsWith("/cookie")) {
    r.writeHead(200, { "content-type": "text/html" });
    return r.end("<title>cookie</title><script>document.title = document.cookie || 'none'</script>");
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
fakeChrome(HOST);
const { state, agent, session, ev, shot, ui, bar, close, cdp } = await launch({
  out: OUT,
  env: { DAYBREAK_DOWNLOADS: DOWN, DAYBREAK_IMPORT_ROOT: CHROME, DAYBREAK_IMPORT_KEY: "test-key" },
  args: ["--use-fake-device-for-media-stream"], // a camera that is not this Mac's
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
await check("a site that wants the camera is let ask, the user is asked, and the answer counts", async () => {
  await go(base + "/camera");
  const pg = await session(base + "/camera");
  const camera =
    `navigator.mediaDevices.getUserMedia({video:true}).then(s=>'stream '+s.getVideoTracks().length, e=>e.name)`;
  // Undecided must not read as blocked, or sites give up without asking.
  assert.equal(await ev(pg, `navigator.permissions.query({name:'camera'}).then(s=>s.state)`), "granted");
  ev(pg, camera).catch(() => {}); // the camera starting cuts this one call short; its answer is read again below
  await sleep(900);
  assert.match(await ev(ui, `document.querySelector('#ask').textContent`), /camera/);
  await ev(ui, `document.querySelector('#ask .primary').click()`);
  await sleep(500);
  assert.equal(await ev(pg, camera), "stream 1");
});
await check("a page that cannot be reached is explained, with its address still in the field", async () => {
  await go("http://127.0.0.1:1/nowhere");
  await until(async () => (await active()) === "Can’t reach this page");
  assert.equal(await ev(ui, `document.querySelector('#url').value`), "http://127.0.0.1:1/nowhere");
  await shot(await session("/ui/error.html"), "f8-error.png");
  await go(base + "/back-again");
  await until(async () => (await active()) === "back-again");
});
let st; // the settings page
await check("Settings open in a tab of their own, and only that tab can change them", async () => {
  await ev(ui, `browser.send('settings')`);
  await until(async () => (await active()) === "Settings");
  assert.equal(await ev(ui, `document.querySelector('#url').value`), "", "its own address is not shown");
  st = await until(() => session("/ui/settings.html"));
  assert.equal(await ev(st, `typeof window.settings.set`), "function");
  assert.equal(
    await ev(st, `[...document.querySelectorAll('section h2')].map(h=>h.textContent).join('|')`),
    "General|Appearance|Downloads|Privacy and security|Profiles|Extensions|Agents|Keyboard shortcuts|About",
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
/** The settings page, once it shows its title in the given words (it reloads itself when the language changes). */
const settingsIn = (title) =>
  until(async () => {
    const s = await session("/ui/settings.html");
    return (await ev(s, `document.querySelector('aside h1')?.textContent`)) === title && s;
  });
await check("in Chinese, the browser says everything in Chinese; and back in English", async () => {
  // Not awaited: the settings page reloads itself in the new language before the call could answer.
  await ev(st, `void settings.set('lang','zh-CN')`);
  await until(async () => (await ev(ui, `document.querySelector('#url').placeholder`)) === "搜索或输入网址");
  assert.equal(await ev(ui, `document.querySelector('#spaceBtn').title`), "工作台总览 (⌥S)");
  st = await settingsIn("设置");
  await shot(st, "f10-settings-zh.png");
  await ev(st, `void settings.set('lang','en')`);
  await until(async () => (await ev(ui, `document.querySelector('#url').placeholder`)) === "Search or enter address");
  st = await settingsIn("Settings");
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
const title = () => ev(ui, `state.tabs.find(t=>t.id===state.active)?.title`);
await check(
  "a private Desk keeps its logins to itself, records nothing, and forgets everything when it closes",
  async () => {
    await ev(ui, `browser.send('newSpace', 'Private')`);
    await sleep(1500);
    assert.equal(await ev(ui, `state.space.profile.private`), true);
    assert.match(await ev(ui, `document.body.className`), /\bprivate\b/);
    await go(base + "/setcookie");
    await go(base + "/cookie");
    assert.equal(await title(), "seen=1");
    assert.equal(await ev(ui, `state.canStar`), false, "nothing to bookmark into");
    assert.equal(await ev(ui, `state.extensions`), 0);
    await shot(ui, "f11-private.png");
    await ev(ui, `browser.send('closeTab')`);
    await sleep(1200);
    assert.equal(await ev(ui, `!!state.space.profile.private`), false, "back on your own Desk");
    await go(base + "/cookie");
    assert.equal(await title(), "none", "your own profile never saw it");
    await ev(ui, `browser.send('newSpace', 'Private')`);
    await sleep(1500);
    await go(base + "/cookie");
    assert.equal(await title(), "none", "a new private Desk starts empty");
    await ev(ui, `browser.send('closeTab')`);
    await sleep(800);
    await ev(ui, `browser.send('history')`);
    await sleep(900);
    const rows = await ev(
      await session("/ui/history.html"),
      `[...document.querySelectorAll('a.row')].map(a=>a.href).join()`,
    );
    assert.ok(!rows.includes("/setcookie"), rows);
    await ev(ui, `browser.send('closeTab')`);
    await sleep(300);
  },
);
let work;
await check("a Chrome profile moves in: its login, bookmarks, history and extensions", async () => {
  await ev(ui, `browser.send('settings')`);
  await sleep(900);
  st = await session("/ui/settings.html");
  const s = await ev(st, `settings.get()`);
  assert.deepEqual(s.imports.map((p) => p.id + " " + p.name), ["Chrome/Default Work"]);
  const r = await ev(
    st,
    `settings.run('importBrowser', { id: 'Chrome/Default', into: 'new', what: { cookies: true, bookmarks: true, history: true, extensions: true } }).then(x => x.result)`,
  );
  assert.deepEqual(
    { cookies: r.cookies, bookmarks: r.bookmarks, history: r.history, extensions: r.extensions, noKey: r.noKey },
    { cookies: 1, bookmarks: 1, history: 2, extensions: 1, noKey: false },
  );
  await sleep(400);
  st = await session("/ui/settings.html");
  await ev(st, `document.querySelector('#profiles').scrollIntoView()`);
  await shot(st, "f12-import.png");
  const after = await ev(st, `settings.get()`);
  assert.ok(after.profiles.some((p) => p.id === r.profile && p.name === "Work"));
  work = r.profile;
  assert.deepEqual(after.extensions.map((x) => x.name + " " + x.enabled + " " + x.error), ["Page Marker true "]);
  await ev(ui, `browser.send('newSpace', ${JSON.stringify(r.profile)})`);
  await sleep(1500);
  await go(base + "/cookie?work");
  assert.equal(await title(), "imported=yes", "signed in as in Chrome");
  assert.equal(
    await ev(await session(base + "/cookie?work"), `document.documentElement.dataset.marked`),
    "yes",
    "the extension runs in the page",
  );
  assert.equal(await ev(ui, `state.extensions`), 1);
  assert.equal(await ev(ui, `document.querySelector('#ext').hidden`), false);
  await type("ofte");
  assert.match(await ev(ui, `document.querySelector('#omni').textContent`), /often/, "Chrome's history is offered");
  await ev(ui, `document.querySelector('#url').blur()`);
  await ev(ui, `browser.send('closeTab')`);
  await sleep(800);
});
await check("an extension can be switched off and removed", async () => {
  st = await session("/ui/settings.html");
  const id = (await ev(st, `settings.get()`)).extensions[0].id;
  await ev(st, `settings.run('setExtension', { id: ${JSON.stringify(id)}, on: false })`);
  assert.equal((await ev(st, `settings.get()`)).extensions[0].enabled, false);
  await ev(st, `settings.run('removeExtension', ${JSON.stringify(id)})`);
  assert.equal((await ev(st, `settings.get()`)).extensions.length, 0);
  assert.equal(await ev(ui, `state.extensions`), 0);
  await ev(st, `settings.run('deleteProfile', ${JSON.stringify(work)})`);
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
await check("refreshing the overview keeps keyboard focus and the active filter in sync", async () => {
  await ev(ui, `document.querySelector('.card.agent').focus(); document.querySelector('#busy').click()`);
  assert.equal(await ev(ui, `document.activeElement.matches('.card.agent')`), true);
  assert.equal(await ev(ui, `document.querySelector('#busy').getAttribute('aria-pressed')`), "true");
  assert.equal(
    await ev(ui, `document.querySelector('.knob').style.width`),
    await ev(ui, `document.querySelector('.seg.agent').offsetWidth + "px"`),
  );
  await ev(ui, `document.querySelector('.seg.all').click()`);
  assert.equal(await ev(ui, `document.querySelector('#busy').getAttribute('aria-pressed')`), "false");
});
await check("Find reveals the search field in a compact overview", async () => {
  await ev(ui, `document.body.dispatchEvent(new KeyboardEvent("keydown", {key:"f", metaKey:true, bubbles:true}))`);
  assert.equal(await ev(ui, `document.activeElement.id`), "q");
  await ev(ui, `document.activeElement.value = 'expedia'; document.activeElement.dispatchEvent(new Event('input'))`);
  assert.equal(await ev(ui, `document.querySelectorAll('#grid .card:not([hidden])').length`), 1);
  await ev(ui, `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape", bubbles:true}))`);
  assert.equal(await ev(ui, `document.querySelector('#panel').classList.contains('few')`), true);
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
await check("no page is marked as driven by automation, and the language header says what the page reads", async () => {
  await agent(`const t=await taskSpace('honest'); await t.page('p1').goto('${base}/agent-honest');`);
  await ev(ui, `browser.send('openSpace', 0)`);
  await sleep(600);
  await ev(ui, `browser.send('newTab')`);
  await sleep(500);
  await go(base + "/mine-honest");
  for (const path of ["/agent-honest", "/mine-honest"]) { // an agent's page, and one of the user's own
    const pg = await session(base + path);
    assert.equal(await ev(pg, `navigator.webdriver`), false, path);
    const header = await ev(pg, `fetch('/accept-language').then(r => r.text())`);
    assert.equal(
      header.split(",").map((l) => l.split(";")[0]).join(","),
      (await ev(pg, `navigator.languages`)).join(","),
    );
  }
});
// Use the smallest supported window with enough tabs to overflow it.
const waitForUi = (expression) =>
  until(() => ev(ui, expression), 5000).catch((error) => {
    throw new Error(`Could not verify ${expression} (${error.message})`);
  });
await cdp.send(
  "Emulation.setDeviceMetricsOverride",
  { width: 640, height: 440, deviceScaleFactor: 1, mobile: false },
  ui,
);
await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] }, ui);
await check("the selected tab and its close button stay within the strip at either end", async () => {
  const before = await ev(ui, "state.tabs.length");
  await ev(ui, `for (let i = 0; i < 8; i++) browser.send('newTab')`);
  await waitForUi(`state.tabs.length === ${before + 8} && state.active === state.tabs.at(-1).id`);
  const visible = `(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const strip = rect('#tabs'), tab = rect('.tab.on:not(.leaving)'), close = rect('.tab.on:not(.leaving) .x');
    return strip.left <= tab.left && close.right <= tab.right && tab.right <= strip.right &&
      strip.right <= rect('#newTab').left && rect('#spaceBtn').right <= innerWidth;
  })()`;
  await waitForUi(visible);
  await waitForUi(`state.tabs.slice(-8).every(tab => !tab.loading && tab.title === "New Tab")`);
  await shot(ui, "narrow-tabs.png");
  for (const index of [0, -1]) {
    await ev(ui, `browser.send('selectTab', state.tabs.at(${index}).id)`);
    await waitForUi(`state.active === state.tabs.at(${index}).id && ${visible}`);
  }
  await ev(ui, `document.querySelector('.tab.on .x').click()`);
  await waitForUi(`state.tabs.length === ${before + 7} && ${visible}`);
});
await check("New Tab leaves the overview with the address ready for typing", async () => {
  await ev(ui, `document.querySelector('#spaceBtn').click()`);
  await waitForUi(`state.panel && document.querySelector('.current .shot:not([hidden])') !== null`);
  assert.equal(await ev(ui, `document.querySelector('.current .mtab.on')?.dataset.id === String(state.active)`), true);
  assert.equal(await ev(ui, `document.querySelector('#panel').scrollWidth <= innerWidth`), true);
  await shot(ui, "narrow-overview.png");
  const before = await ev(ui, "state.tabs.length");
  await ev(ui, `browser.send('newTab')`);
  await waitForUi(`!state.panel && state.tabs.length === ${before + 1} && document.activeElement.id === 'url'`);
});
await check("both profile menus fit when a long name makes the toolbar wrap", async () => {
  await ev(ui, `browser.send('addProfile', 'Wide profile name '.repeat(2))`);
  await ev(ui, `document.querySelector('#spaceBtn').click()`);
  await waitForUi(`state.panel && state.profiles.length > 1`);
  for (const button of ["pfilter", "pick"]) {
    await ev(ui, `document.querySelector('#${button}').click()`);
    assert.equal(
      await ev(
        ui,
        `(() => {
      const menu = document.querySelector('#row .menu:not([hidden])').getBoundingClientRect();
      return menu.left >= 0 && menu.right <= innerWidth && menu.bottom <= innerHeight;
    })()`,
      ),
      true,
      button,
    );
  }
  await ev(ui, `document.querySelector('#boardBtn').click()`);
  await waitForUi("!state.panel");
});
await check("a page that finishes loading under the overview fills in its preview", async () => {
  await ev(ui, `browser.send('navigate', '${base}/delayed-preview')`);
  const response = await until(() => pendingPreview, 5000);
  try {
    await ev(ui, `document.querySelector('#spaceBtn').click()`);
    await waitForUi("!!state.panel");
  } finally {
    response.writeHead(200, { "content-type": "text/html" });
    response.end("<title>Ready</title><body bgcolor=blue>");
  }
  await waitForUi(`(() => {
    const image = document.querySelector('.current .shot:not([hidden])');
    if (!image?.naturalWidth) return false;
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(image, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return b > 220 && r + g + b < 300;
  })()`);
  await ev(ui, `document.querySelector('#boardBtn').click()`);
  await waitForUi("!state.panel");
});
await check("choosing a Desk during the opening animation works on the first click", async () => {
  // Let the hidden test window run the same animations as the visible app.
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, ui);
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  }, ui);
  // Click in the same renderer turn as the entrance, without polling for a short-lived animation over CDP.
  const key = await ev(
    ui,
    `new Promise((resolve, reject) => {
    const panel = document.querySelector('#panel');
    const observer = new MutationObserver(() => {
      if (panel.hidden) return;
      observer.disconnect();
      if (!document.querySelector('.flying')) return reject(new Error('overview opened without an animation'));
      const card = panel.querySelector('.card.agent:not([hidden])');
      if (!card) return reject(new Error('no visible agent Desk to select'));
      card.click();
      resolve(card.dataset.key);
    });
    observer.observe(panel, {attributes: true, attributeFilter: ['hidden']});
    document.querySelector('#spaceBtn').click();
  })`,
  );
  await waitForUi(`!state.panel && state.space.key === ${Number(key)} && !document.querySelector('.flying')`);
  assert.equal(await ev(ui, `document.querySelector('#chip').textContent`), "honest");
});
console.log(`${passed} checks passed; pictures in ${OUT}`);
await close();
site.close();
process.exit(process.exitCode || 0);
