// Drives the Electron build with its window hidden through what a person does in the toolbar and the overview (address
// suggestions, find in page, tabs, downloads, the control bar), checks each, and saves pictures of the interface.
// Run: node test/feature-look.mjs <output folder>
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import net from "node:net";
import assert from "node:assert/strict";
const { launch, sleep, until } = await import("./harness.mjs");
const OUT = process.argv[2] || mkdtempSync(join(tmpdir(), "daybreak-feature-"));
const DOWN = mkdtempSync(join(tmpdir(), "daybreak-down-"));
/** What the browser would have said on this Mac, a notification a line. */
const HINTS = join(DOWN, "hints.txt");
// A Chrome of our own making, as it keeps its files: one profile with a login cookie, a bookmark, some history, and an
// extension that marks every page it runs in.
const CHROME = mkdtempSync(join(tmpdir(), "daybreak-chrome-"));
function fakeChrome(host) {
  const root = join(CHROME, "Google", "Chrome"), prof = join(root, "Default");
  const versions = join(prof, "Extensions", "a".repeat(32));
  const ext = join(versions, "1.10_0");
  mkdirSync(ext, { recursive: true });
  mkdirSync(join(versions, "1.9_0"));
  writeFileSync(
    join(versions, "1.9_0", "manifest.json"),
    JSON.stringify({ manifest_version: 3, name: "Old", version: "1.9" }),
  );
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
  writeFileSync(
    join(ext, "manifest.json"),
    JSON.stringify({
      manifest_version: 3,
      name: "Page Marker",
      version: "1.10",
      // As an ad blocker asks: leave to filter requests, and to see and open tabs.
      permissions: ["declarativeNetRequest", "tabs", "storage"],
      host_permissions: ["<all_urls>"],
      background: { service_worker: "worker.js" },
      action: { default_title: "Mark this page" },
      content_scripts: [{ matches: ["<all_urls>"], js: ["mark.js"], run_at: "document_end" }],
    }),
  );
  writeFileSync(
    join(ext, "mark.js"),
    `document.documentElement.dataset.marked = "yes";
    if (location.pathname === "/ask-extension") {
      chrome.runtime.sendMessage("open a tab").then((answer) => {
        document.documentElement.dataset.answer = JSON.stringify(answer);
      });
    }`,
  );
  writeFileSync(
    join(ext, "worker.js"),
    `chrome.action.setBadgeText({ text: "3" });
    chrome.action.onClicked.addListener(() => chrome.action.setBadgeText({ text: "hit" }));
    chrome.runtime.onMessage.addListener((ask, sender, reply) => {
      (async () => {
        await chrome.storage.sync.set({ kept: 1 });
        const made = await chrome.tabs.create({ url: sender.origin + "/opened-by-extension", active: false });
        const tabs = await chrome.tabs.query({});
        reply({
          kept: (await chrome.storage.sync.get("kept")).kept,
          made: made.id,
          urls: tabs.map((tab) => tab.url),
          oneApi: browser === chrome,
        });
      })();
      return true;
    });`,
  );
}
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
let pendingPreview;
/** A place pages point to and nothing ever asks anything of: whoever calls there did so ahead of any request. */
const quiet = async () => {
  const place = { calls: 0 };
  const server = net.createServer(() => place.calls++);
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return Object.assign(place, { origin: `http://127.0.0.1:${server.address().port}` });
};
const linked = await quiet(), hinted = await quiet();
/** A site other pages fetch a picture from. It hangs up after each answer, so calls and requests can be told apart. */
const pictures = { calls: 0, asked: 0 };
const pictureSite = http.createServer((_, r) => {
  pictures.asked++;
  r.writeHead(200, { "content-type": "image/png", connection: "close" }).end(Buffer.from(PIXEL, "base64"));
}).on("connection", () => pictures.calls++);
await new Promise((ok) => pictureSite.listen(0, "127.0.0.1", ok));
const site = http.createServer((q, r) => {
  const ahead = {
    "/link-away": `<a href="${linked.origin}/" style="display:block;padding:60px">far</a>`,
    "/hint-away": `<link rel="preconnect" href="${hinted.origin}">`,
    "/with-picture": `<img src="http://127.0.0.1:${pictureSite.address().port}/pixel.png">`,
  }[q.url];
  if (ahead) {
    r.writeHead(200, { "content-type": "text/html" });
    return r.end(`<title>${q.url.slice(1)}</title>${ahead}`);
  }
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
  // A picture only a signed-in visitor is given.
  if (q.url === "/icon.png") {
    const signedIn = /seen=1/.test(q.headers.cookie || "");
    r.writeHead(signedIn ? 200 : 403, { "content-type": "image/png" });
    return r.end(signedIn ? Buffer.from(PIXEL, "base64") : "");
  }
  if (q.url === "/with-icon") {
    r.writeHead(200, { "content-type": "text/html" });
    return r.end(`<title>with-icon</title><link rel="icon" href="/icon.png">`);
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
  env: {
    DAYBREAK_DOWNLOADS: DOWN,
    DAYBREAK_HINTS_FILE: HINTS,
    DAYBREAK_IMPORT_ROOT: CHROME,
    DAYBREAK_IMPORT_KEY: "test-key",
  },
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

for (const name of ["alpha-page", "beta-page", "gamma-page"]) {
  if (name !== "alpha-page") await ev(ui, `browser.send('newTab')`);
  await until(async () => (await active()) === "New Tab");
  await go(`${base}/${name}`);
  await until(async () => (await active()) === name);
}
await check("three tabs open in order", async () => assert.equal(await tabs(), "alpha-page|beta-page|gamma-page"));
await check("a site opened from the start page puts its address in the field, and never over typed text", async () => {
  const field = "document.querySelector('#url')";
  await ev(ui, "browser.send('newTab')");
  await until(() => ev(ui, `state.tabs.length === 4 && document.activeElement === ${field} && !${field}.value`));
  // The page has the keyboard now, though the field is still the active element of its own document.
  const open = async (path) => {
    await ev(ui, `browser.send('navigate', ${JSON.stringify(base + path)})`);
    await until(() => ev(ui, `state.tabs.at(-1).url.endsWith(${JSON.stringify(path)})`));
  };
  await open("/alpha-page");
  assert.equal(await ev(ui, `${field}.value`), `${base}/alpha-page`);
  await ev(ui, `${field}.value = "half a thought"`);
  await open("/beta-page");
  assert.equal(await ev(ui, `${field}.value`), "half a thought");
  await ev(ui, "browser.send('closeTab')");
  await until(() => ev(ui, "state.tabs.length === 3"));
});
await check("the tab in front shows its close button, and the others keep theirs out of sight", async () => {
  // Where each button rests, not how far its fade has got: a window that is not drawn does not advance a transition.
  const shown = await ev(
    ui,
    `(() => {
    const root = document.documentElement;
    root.classList.add("still");
    const seen = [...document.querySelectorAll(".tab")].map((tab) =>
      [tab.classList.contains("on"), getComputedStyle(tab.querySelector(".x")).opacity > 0]);
    root.classList.remove("still");
    return seen;
  })()`,
  );
  assert.equal(shown.length, 3);
  assert.ok(shown.every(([front, visible]) => front === visible), JSON.stringify(shown));
});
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
      await ev(
        ui,
        `(() => {
      const rows = document.querySelectorAll("#omni .sug");
      rows[1].dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
      return document.querySelectorAll("#omni .on").length === 1 && rows[1].matches(".on") &&
        document.querySelector("#url").value;
    })()`,
      ),
      "beta",
      "the pointer moves the one highlight and leaves the field as typed",
    );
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
  // The page is back on top once the list has left.
  await until(() => ev(ui, `document.querySelector('#omni').hidden && !state.over`));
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
  await ev(pg, `void ${camera}.then(r => window.first = r)`);
  await until(() => ev(ui, `state.ask?.what === "camera"`));
  assert.match(await ev(ui, `document.querySelector('#ask').textContent`), /camera/);
  await ev(ui, `document.querySelector('#ask .primary').click()`);
  // The page that asked is the page that gets the answer: allowing must not load it again.
  assert.equal(await until(() => ev(pg, "window.first")), "stream 1");
  assert.equal(await ev(pg, camera), "stream 1");
});
await check("a camera grant does not silently allow a microphone", async () => {
  const pg = await session(base + "/camera");
  const both = `navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(() => "stream", e => e.name)`;
  await ev(pg, `void (${both})`);
  await until(() => ev(ui, `state.ask?.what === "microphone"`), 4000);
  await ev(ui, `document.querySelector('#ask .pill.ghost').click()`);
  await until(
    () => ev(pg, `navigator.permissions.query({ name: 'microphone' }).then(s => s.state === 'denied')`),
    4000,
  );
  assert.equal(await ev(pg, both), "NotAllowedError");
  assert.equal(await ev(pg, `navigator.permissions.query({ name: 'camera' }).then(s => s.state)`), "granted");
});
await check("a question waits for its page, and those asked together follow one another", async () => {
  await go(base + "/together");
  const pg = await session(base + "/together");
  // Chromium holds back what a page out of sight asks for, and the window of these checks is never on screen.
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, pg);
  const asking = await ev(ui, `state.active`);
  await ev(
    pg,
    `(navigator.mediaDevices.getUserMedia({ video: true }).then(() => window.camera = "yes", e => window.camera = e.name),
    navigator.geolocation.getCurrentPosition(() => window.place = "yes", e => window.place = e.code), 1)`,
  );
  await until(() => ev(ui, `state.ask?.what === "geolocation"`));
  assert.equal(await until(() => ev(pg, "window.camera")), "yes", "the site's camera was allowed before");
  await ev(ui, `send("newTab")`);
  await until(async () => (await active()) === "New Tab");
  assert.equal(await ev(ui, `state.ask`), null);
  await ev(ui, `send("selectTab", ${asking})`);
  await until(() => ev(ui, `state.ask?.what === "geolocation"`));
  await ev(ui, `document.querySelector('#ask .pill.ghost').click()`);
  assert.equal(await until(() => ev(pg, "window.place")), 1);
});
await check("what a page has asked for can be changed from the address bar", async () => {
  const camera = `[...document.querySelectorAll('#accessPanel .use')].find(row => row.textContent.includes('Camera'))`;
  assert.equal(await ev(ui, `document.querySelector('#access').className`), "off", "its location was refused");
  await ev(ui, `document.querySelector('#access').click()`);
  await until(() => ev(ui, `state.over && !!${camera}`));
  await shot(ui, "f7-access.png");
  await ev(ui, `${camera}.querySelector('button:last-child').click()`);
  await until(() => ev(ui, `state.access.some(({ name, value }) => name === "camera" && value === "block")`));
  await ev(ui, `document.querySelector('#accessPanel .foot .pill').click()`);
  await until(() => ev(ui, `state.access.length === 0 && !state.over`));
  const pg = await session(base + "/together");
  assert.equal(
    await ev(pg, `navigator.mediaDevices.getUserMedia({ video: true }).then(() => "yes", e => e.name)`),
    "NotAllowedError",
  );
  await until(() => ev(ui, `state.access.length === 1`));
  await ev(ui, `send("setAccess", { key: state.access[0].key, value: "allow" })`);
  await until(() => ev(ui, `state.access[0].value === "allow"`));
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
  // The page draws its sections once the main process has told it the settings.
  const sections = () => ev(st, `[...document.querySelectorAll('section h2')].map(h=>h.textContent).join('|')`);
  await until(sections);
  assert.equal(
    await sections(),
    "General|Appearance|Downloads|Privacy and security|Profiles|Extensions|Agents|Keyboard shortcuts|About",
  );
  assert.equal(
    await ev(await session(base + "/back-again"), `typeof window.settings`),
    "undefined",
    "a website gets nothing",
  );
  await shot(st, "f9-settings.png");
});
await check("vertical tabs reorder, resize and collapse without replacing the page", async () => {
  const width = await ev(ui, "innerWidth");
  const waitWidth = async (left) => {
    await until(
      () => ev(ui, `state.strip.left === ${left} && document.querySelector("#tabRail").offsetWidth === ${left}`),
      4000,
    );
    await until(() => ev(st, `innerWidth === ${width - left - 6}`), 4000);
  };
  const ids = () => ev(ui, "state.tabs.map(x => x.id)");
  const before = await ids();
  const drag = async (x, y, dx, dy) => {
    for (const type of ["mousePressed", "mouseMoved", "mouseReleased"]) {
      await cdp.send("Input.dispatchMouseEvent", {
        type,
        x,
        y,
        button: "left",
        buttons: type === "mouseReleased" ? 0 : 1,
        clickCount: 1,
      }, ui);
      if (type === "mousePressed") {
        x += dx;
        y += dy;
      }
    }
  };
  try {
    // Chromium defers successive viewport updates in a hidden window.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, st);
    await ev(st, "document.querySelector('#appearance .radios button:last-child').click()");
    await waitWidth(240);
    assert.deepEqual(
      await ev(
        ui,
        `["#toolbar","#bookmarkBar","#frame",".tab"].map(s => {
      const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top];
    })`,
      ),
      [[240, 6], [240, 46], [240, 81], [12, 131]],
    );
    assert.equal(await ev(st, "innerHeight"), await ev(ui, "innerHeight - 81 - 6"));
    assert.equal(await ev(ui, "document.querySelector('#tabs').getAttribute('aria-orientation')"), "vertical");
    const y = await ev(ui, "document.querySelector('.tab.on').getBoundingClientRect().top + 16");
    await drag(74, y, 0, -36);
    await until(() => ev(ui, "state.tabs.at(-2).id === state.active"), 4000);
    assert.deepEqual(await ids(), [...before.slice(0, -2), before.at(-1), before.at(-2)]);
    await drag(238, 160, 40, 0);
    await waitWidth(280);
    const toggle = "document.querySelector('#railToggle').click()";
    await ev(ui, toggle);
    await waitWidth(56);
    assert.deepEqual(
      await ev(
        ui,
        `["#toolbar","#bookmarkBar","#frame",".tab"].map(s => {
      const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top];
    })`,
      ),
      [[108, 6], [56, 46], [56, 81], [12, 203]],
    );
    assert.equal(await ev(ui, "document.querySelector('.tab.on .title').offsetWidth"), 0);
    assert.equal(
      await ev(
        ui,
        `[...document.querySelectorAll(".tab")].filter((tab) => {
      const box = tab.getBoundingClientRect(), icon = tab.querySelector(".fav").getBoundingClientRect();
      return tab.querySelector(".x").offsetWidth || Math.abs(icon.left - box.left - (box.right - icon.right)) > 0.5;
    }).length`,
      ),
      0,
      "a folded tab is its icon alone, in the middle",
    );
    const controls = () =>
      ev(
        ui,
        `['#railToggle','#spaceBtn','#searchTabs','#newTab'].map(s => {
      const r = document.querySelector(s).getBoundingClientRect();
      return [r.x + r.width/2, r.y + r.height/2];
    })`,
      );
    assert.deepEqual(
      await controls(),
      [[28, 63], [28, 99], [28, 135], [28, 171]],
      "folded, the controls stand as far apart as the tabs",
    );
    await ev(ui, toggle);
    await waitWidth(280);
    await ev(ui, "browser.send('resizeTabs',240)");
    await waitWidth(240);
    assert.deepEqual(await controls(), [[214, 26], [120, 63], [182, 26], [120, 99]]);
    assert.equal(
      await ev(
        ui,
        `(() => {
      const changes = new MutationObserver(() => {});
      changes.observe(document.querySelector('#tabs'), {attributes:true,childList:true,subtree:true});
      const copy = structuredClone(state);
      copy.nav.back = !state.nav.back;
      render(copy);
      const count = changes.takeRecords().length;
      changes.disconnect();
      return count;
    })()`,
      ),
      0,
    );
  } finally {
    await ev(st, "settings.set('verticalTabs', false)");
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }, st);
    await until(() => ev(ui, "state.strip.left === 0 && !document.body.classList.contains('vertical')"), 4000);
  }
});
await check("sidebar motion is interruptible, respects reduced motion and leaves page geometry alone", async () => {
  await ev(st, "settings.set('verticalTabs',true)");
  await until(() => ev(ui, "state.strip.left === 240"));
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, ui);
  const motion = (value) =>
    cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    }, ui);
  try {
    await motion("no-preference");
    const exercise = `(() => {
      const initial = state;
      const frame = document.getElementById("frame");
      const strip = document.getElementById("tabs");
      const current = strip.querySelector(".on");
      const other = state.tabs.find(tab => tab.id !== state.active);
      const marker = () => strip.getAnimations({subtree:true}).filter(a => a.effect.pseudoElement === "::before");
      const page = frame.getBoundingClientRect();
      render({...initial, active:other.id});
      const moving = marker().length;
      const next = frame.getBoundingClientRect();
      render(initial);
      const latest = marker().every(a => a.effect.target === current);
      const compact = {...initial, strip:{...initial.strip, left:56, collapsed:true}};
      render(compact);
      const folding = strip.getAnimations().length;
      render({...initial, still:true});
      const stopped = strip.getAnimations({subtree:true}).length;
      render(initial);
      return [moving, folding, latest, stopped, page.x === next.x && page.width === next.width,
        strip.querySelector(".on") === current, document.getElementById("deskLabel").textContent === initial.space.name];
    })()`;
    assert.deepEqual(await ev(ui, exercise), [1, 1, true, 0, true, true, true]);
    await motion("reduce");
    assert.deepEqual(await ev(ui, exercise), [0, 0, true, 0, true, true, true]);
  } finally {
    await cdp.send("Emulation.setEmulatedMedia", { features: [] }, ui);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }, ui);
    await ev(st, "settings.set('verticalTabs',false)");
    await until(() => ev(ui, "!state.strip.left"));
  }
});
await check("a bookmark can be removed from the bar without opening its page", async () => {
  await ev(st, "settings.set('verticalTabs',true)");
  try {
    const top = () => ev(ui, `document.querySelector("#frame").getBoundingClientRect().top`);
    await until(async () => (await ev(ui, "state.bookmarks.length")) === 1 && (await top()) === 81, 4000);
    await ev(ui, "browser.send('removeBookmark', { profile: state.space.profile.id, url: state.bookmarks[0].url })");
    await until(() => ev(ui, `!state.bookmarks.length && document.querySelector("#bookmarkBar").hidden`), 4000);
    assert.equal(await top(), 46, "the page takes the room of the empty bar");
  } finally {
    await ev(st, "settings.set('verticalTabs',false)");
    await until(() => ev(ui, "!state.strip.left"));
  }
});
// What the tab search lists, and what it should: the tabs as they stand in the strip, or the one used last first.
const typeQuery = (query) =>
  ev(
    ui,
    `(() => {
  const q = document.querySelector("#tabQuery");
  q.value = ${JSON.stringify(query)};
  q.dispatchEvent(new Event("input"));
  return document.querySelectorAll("#tabResults .sug").length;
})()`,
  );
const searchOpen = () => until(() => ev(ui, "state.over && document.activeElement.id === 'tabQuery'"), 5000);
const listed = `[...document.querySelectorAll("#tabResults .sug")].map((row) => row.id).join()`;
const inStripOrder = `state.tabs.map((tab) => "result-" + tab.id).join()`;
const recentFirst = `state.tabs.toSorted((a, b) => b.usedAt - a.usedAt).map((tab) => "result-" + tab.id).join()`;
const usedLast = `"result-" + state.tabs.filter((tab) => tab.id !== state.active)
  .reduce((a, b) => (b.usedAt > a.usedAt ? b : a)).id`;
await check("the open sidebar searches its tabs in place, by any words, and Return goes to the one found", async () => {
  const settingsId = await ev(ui, "state.active");
  try {
    await ev(st, "settings.set('verticalTabs',true)");
    await until(() => ev(ui, "state.strip.left === 240"));
    const rows = (list) =>
      ev(ui, `[...document.querySelectorAll("${list}")].map(e => Math.round(e.getBoundingClientRect().top)).join()`);
    const tabRows = await rows("#tabs .tab");
    await ev(ui, "document.querySelector('#searchTabs').click()");
    await searchOpen();
    assert.equal(await rows("#tabResults .sug"), tabRows, "no row moves when the search takes the list's place");
    assert.equal(
      await ev(
        ui,
        `(() => {
      const box = document.querySelector("#tabPicker").getBoundingClientRect();
      return box.left === 0 && box.width === state.strip.left && box.bottom === innerHeight;
    })()`,
      ),
      true,
      "the search fills the sidebar",
    );
    assert.equal(await ev(ui, `${listed} === ${inStripOrder}`), true, "with the results where the tabs stand");
    assert.equal(
      await ev(ui, `document.querySelector("#tabResults .on").id === ${usedLast}`),
      true,
      "the highlight starts on the tab used before this one",
    );
    await ev(ui, "window.firstSearchResult = document.querySelector('#tabResults .sug')");
    const saysNoMatch = () => ev(ui, "!document.querySelector('#noTabs').hidden");
    assert.equal(await typeQuery("no match anywhere"), 0);
    assert.equal(await saysNoMatch(), true, "an empty list says why");
    await typeQuery("");
    assert.equal(await saysNoMatch(), false, "and says nothing while there are results");
    assert.equal(await ev(ui, "firstSearchResult === document.querySelector('#tabResults .sug')"), true);
    assert.equal(await typeQuery("SETTINGS"), 1);
    assert.equal(
      await ev(ui, "!!document.querySelector('#tabResults .sug.here .burst')"),
      true,
      "the tab in front is marked, and a page of ours has its icon",
    );
    assert.equal(await typeQuery(`again ${HOST} back`), 1, "words match in any order, in the title or the address");
    assert.ok(await ev(ui, `CSS.highlights.get("tab-match").size`) >= 3, "and each is marked where it shows");
    assert.ok(await typeQuery(HOST) > 0);
    await ev(ui, `document.querySelector('#tabQuery').dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown"}))`);
    const target = await ev(ui, "Number(document.querySelector('#tabResults .on').id.split('-')[1])");
    await ev(ui, `document.querySelector('#tabQuery').dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}))`);
    await until(
      () =>
        ev(
          ui,
          `state.active === ${target} && !state.over`,
        ),
      5000,
    );
  } finally {
    await ev(ui, "delete window.firstSearchResult");
    await ev(ui, `browser.send('selectTab', ${settingsId})`);
    await ev(st, "settings.set('verticalTabs',false)");
    await until(() => ev(ui, `state.active === ${settingsId} && !state.strip.left`));
  }
});
await check("folded or along the top, the tab search floats with the tab used last first", async () => {
  const floats = async (opener, placed) => {
    await ev(ui, opener);
    await searchOpen();
    assert.equal(
      await ev(ui, `!document.querySelector("#tabQuery").value && !CSS.highlights.has("tab-match")`),
      true,
      "each opening starts with no query",
    );
    assert.equal(await ev(ui, `${listed} === ${recentFirst}`), true);
    assert.equal(await ev(ui, `state.tabs.find((tab) => tab.id === state.active).usedAt > 0`), true);
    assert.equal(await ev(ui, `document.querySelector("#tabResults .on").id === ${usedLast}`), true);
    assert.equal(
      await ev(
        ui,
        `(() => {
      const box = document.querySelector("#tabPicker").getBoundingClientRect();
      const button = document.querySelector("#searchTabs").getBoundingClientRect();
      return ${placed};
    })()`,
      ),
      true,
    );
    await ev(ui, "browser.send('searchTabs')");
    await until(() => ev(ui, "!state.over"));
  };
  // Along the top it hangs below its button; beside the folded sidebar it clears the button's column.
  await floats(
    "document.querySelector('#searchTabs').click()",
    "box.top > button.bottom && box.left < button.left && button.right < box.right",
  );
  try {
    await ev(st, "settings.set('verticalTabs',true)");
    await until(() => ev(ui, "state.strip.left === 240"));
    await ev(ui, "browser.send('collapseTabs')");
    await until(() => ev(ui, "state.strip.collapsed"));
    await floats("browser.send('searchTabs')", "box.left > button.right && box.left >= state.strip.left");
  } finally {
    await ev(ui, "state.strip.collapsed && browser.send('collapseTabs')");
    await ev(st, "settings.set('verticalTabs',false)");
    await until(() => ev(ui, "!state.strip.left"));
  }
});
await check("a tab can be closed from its row in the search, which stays open", async () => {
  const front = await ev(ui, "state.active");
  await ev(ui, "browser.send('newTab')");
  const spare = await until(() => ev(ui, `state.active !== ${front} && state.active`));
  await ev(ui, `browser.send('selectTab', ${front})`);
  await until(() => ev(ui, `state.active === ${front}`));
  await ev(ui, "browser.send('searchTabs')");
  await searchOpen();
  try {
    assert.equal(await ev(ui, `document.querySelector("#tabResults .on").id`), "result-" + spare);
    await ev(ui, `document.querySelector("#result-${spare} .x").click()`);
    await until(() => ev(ui, `!state.tabs.some((tab) => tab.id === ${spare})`));
    await until(() => ev(ui, `state.over && !document.querySelector("#result-${spare}")`));
    assert.equal(await ev(ui, `state.active`), front);
  } finally {
    await ev(ui, "document.querySelector('#tabPicker').hidePopover()");
    await until(() => ev(ui, "!state.over"));
  }
});
await check("Settings rechecks access on return and on demand without losing import options", async () => {
  const file = join(CHROME, "Google", "Chrome", "Local State");
  const recheck = `document.querySelector("#profiles .recheck").click()`;
  await ev(st, `document.querySelector(".igrid .check").click()`);
  try {
    chmodSync(file, 0);
    await ev(st, recheck);
    await until(() => ev(st, `!!document.querySelector(".ilocked") && !S.imports.length`), 4000);
    chmodSync(file, 0o600);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, st);
    await ev(st, `document.dispatchEvent(new Event("visibilitychange"))`);
    await until(() => ev(st, `!document.querySelector(".ilocked") && S.imports.length === 1`), 4000);
    assert.equal(await ev(st, `document.querySelector(".igrid .check").getAttribute("aria-checked")`), "false");
    await ev(st, `document.querySelector(".igrid .check").click()`);
  } finally {
    chmodSync(file, 0o600);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }, st);
  }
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
  assert.equal(await ev(ui, `document.querySelector('#spaceBtn').ariaLabel`), "工作台总览");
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
    assert.equal(await ev(ui, `document.querySelector("#chip").textContent`), "Private Desk");
    const start = await session("private%22%3Atrue");
    assert.equal(await ev(start, `document.querySelector("h1").textContent`), "Private Desk");
    assert.match(
      await ev(start, `getComputedStyle(document.querySelector("h1"), "::before").maskImage`),
      /private.svg/,
    );
    assert.equal(
      await ev(start, `document.getAnimations().some(a => a.effect.getTiming().iterations === Infinity)`),
      false,
    );
    assert.ok(
      await ev(
        start,
        `(document.querySelector("#privacy summary").click(), document.querySelector("#privacy details").open)`,
      ),
    );
    assert.equal(
      await ev(start, `document.querySelector("#none").hidden && !document.querySelector("#privacy").hidden`),
      true,
    );
    await go(base + "/setcookie");
    await go(base + "/cookie?private");
    assert.equal(await title(), "seen=1");
    assert.equal(await ev(ui, `state.canStar`), false, "nothing to bookmark into");
    assert.equal(await ev(ui, `state.extensions`), null);
    const privatePage = await session(base + "/cookie?private");
    await ev(privatePage, `void Notification.requestPermission()`);
    await until(() => ev(ui, `state.ask?.what === "notifications"`), 4000);
    assert.match(await ev(ui, `document.querySelector("#ask small").textContent`), /last private Desk/);
    await ev(ui, `document.querySelector("#ask .pill.ghost").click()`);
    await until(() => ev(ui, "state.ask === null"), 4000);
    assert.equal(await ev(st, `settings.get().then(s => s.perms.some(p => p.profile === 'Private'))`), false);
    await shot(ui, "f11-private.png");
    await ev(ui, `browser.send('togglePanel')`);
    const card = await until(() => ev(ui, `state.panel?.cards.find(c => c.current)`));
    assert.equal(card.tabCount, 1);
    assert.equal(card.shot, null);
    assert.deepEqual(card.tabs, []);
    assert.doesNotMatch(JSON.stringify(card), /127\.0\.0\.1|seen=1/);
    assert.equal(await ev(ui, `document.querySelector(".card.current .host").textContent`), "Preview hidden");
    await ev(ui, `browser.send('togglePanel')`);
    await until(() => ev(ui, "!state.panel"));
    await ev(ui, `browser.send('closeTab')`);
    await sleep(1200);
    assert.equal(await ev(ui, `!!state.space.profile.private`), false, "back on your own Desk");
    await go(base + "/cookie");
    assert.equal(await title(), "none", "your own profile never saw it");
    await ev(ui, `browser.send('newSpace', 'Private')`);
    await sleep(1500);
    await go(base + "/cookie?fresh");
    assert.equal(await title(), "none", "a new private Desk starts empty");
    const reopened = await session(base + "/cookie?fresh");
    await ev(reopened, `void Notification.requestPermission()`);
    await until(() => ev(ui, `state.ask?.what === "notifications"`), 4000);
    await ev(ui, `document.querySelector("#ask .pill.ghost").click()`);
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
  assert.ok(await ev(ui, `state.extensions`), "the Desk's profile runs extensions");
  assert.equal(await ev(ui, `document.querySelector('#ext').hidden`), false);
  await type("ofte");
  assert.match(await ev(ui, `document.querySelector('#omni').textContent`), /often/, "Chrome's history is offered");
  await ev(ui, `document.querySelector('#url').blur()`);
  await ev(ui, `browser.send('closeTab')`);
  await sleep(800);
});
await check("with an extension that filters requests, a site's icon still arrives with the tab's logins", async () => {
  await ev(ui, `browser.send('newTab')`);
  await sleep(500);
  await go(base + "/setcookie");
  await go(base + "/with-icon");
  assert.match(await until(() => ev(ui, `state.tabs.find((tab) => tab.id === state.active).fav`)), /^data:image\//);
  await ev(ui, `browser.send('closeTab')`);
  await sleep(300);
});
await check("an extension opens a tab in the user's Desk, and is never told where our own pages live", async () => {
  const before = await ev(ui, `state.tabs.map((tab) => tab.id)`);
  const front = await ev(ui, `state.active`);
  // One start page left as it is, and beside it the page that asks.
  for (const _ of [1, 2]) {
    await ev(ui, `browser.send('newTab')`);
    await sleep(500);
  }
  await go(base + "/ask-extension");
  const page = await until(() => session(base + "/ask-extension"));
  const answer = JSON.parse(await until(() => ev(page, `document.documentElement.dataset.answer`)));
  assert.equal(answer.kept, 1, "storage.sync keeps what it is given");
  assert.equal(answer.oneApi, true, "under either name, chrome or browser, an extension gets the same API");
  await until(() =>
    ev(ui, `state.tabs.some((tab) => tab.id === ${answer.made} && tab.title === "opened-by-extension")`)
  );
  assert.notEqual(await ev(ui, `state.active`), answer.made, "a tab asked for in the background stays there");
  assert.ok(answer.urls.includes("chrome://newtab/"), "a start page is named as Chrome names it");
  assert.deepEqual(answer.urls.filter((url) => url.startsWith("file:")), []);
  for (const id of await ev(ui, `state.tabs.map((tab) => tab.id)`)) {
    if (!before.includes(id)) await ev(ui, `browser.send('closeTab', ${id})`);
  }
  await ev(ui, `browser.send('selectTab', ${front})`);
  await until(() => ev(ui, `state.active === ${front} && state.tabs.length === ${before.length}`));
});
await check(
  "the extensions button lists an extension under its name with its badge, and pressing it reaches it",
  async () => {
    const listed = () =>
      ev(
        ui,
        `[...document.querySelectorAll("#extList .sug")].map((row) =>
          row.querySelector(".st").textContent + " " + row.querySelector(".badge").textContent)`,
      );
    const open = async () => {
      await ev(ui, `document.querySelector("#ext").click()`);
      await until(() => ev(ui, `state.over && document.querySelector("#extPanel").matches(":popover-open")`));
    };
    // With Settings in front, which is no tab of an extension's, its button still answers.
    const front = await ev(ui, `state.active`);
    await ev(ui, `browser.send('settings')`);
    await until(async () => (await active()) === "Settings");
    await open();
    assert.deepEqual(await until(async () => (await listed()).length && listed()), ["Page Marker 3"]);
    await until(() => ev(ui, `document.querySelector("#extList .dot")?.textContent === "P"`)); // it brought no picture
    const [glass, panel] = await ev(
      ui,
      `(() => {
      const list = document.querySelector("#extPanel");
      for (const opening of list.getAnimations()) opening.finish(); // the glass stands where the list settles
      const { x, y, width } = list.getBoundingClientRect(), at = JSON.parse(glassAt);
      return [[at.x, at.y, at.width], [x, y, width].map(Math.round)];
    })()`,
    );
    assert.deepEqual(glass, panel, "the glass lies under the list");
    await shot(ui, "f13-extensions.png");
    await ev(ui, `document.querySelector("#extList .sug").click()`);
    await until(() => ev(ui, `!state.over`));
    await open();
    assert.deepEqual(await until(async () => (await listed())[0]?.endsWith("hit") && listed()), ["Page Marker hit"]);
    await ev(ui, `document.querySelector("#extPanel").hidePopover()`);
    await until(() => ev(ui, `!state.over`));
    await ev(ui, `browser.send('selectTab', ${front})`);
    await until(() => ev(ui, `state.active === ${front}`));
  },
);
await check("an extension can be switched off and removed", async () => {
  st = await session("/ui/settings.html");
  const id = (await ev(st, `settings.get()`)).extensions[0].id;
  assert.equal(
    await ev(st, `[...document.querySelectorAll("button")].some((b) => b.textContent === "Open the store")`),
    true,
    "the Chrome Web Store is one press away",
  );
  await ev(st, `settings.run('setExtension', { id: ${JSON.stringify(id)}, on: false })`);
  assert.equal((await ev(st, `settings.get()`)).extensions[0].enabled, false);
  await ev(st, `settings.run('removeExtension', ${JSON.stringify(id)})`);
  assert.equal((await ev(st, `settings.get()`)).extensions.length, 0);
  assert.equal(await ev(ui, `state.extensions`), null);
  await ev(st, `settings.run('deleteProfile', ${JSON.stringify(work)})`);
  await ev(ui, `browser.send('closeTab')`);
  await sleep(300);
});
await check("Settings imports only extensions and respects previously disabled copies", async () => {
  await ev(ui, `browser.send('settings','extensions')`);
  st = await until(() => session("/ui/settings.html"));
  const button = "document.querySelector('#extensions .ext-source button')";
  await until(() => ev(st, `!!${button}`));
  const before = await ev(st, "settings.get()");
  await ev(st, `${button}.click()`);
  await until(() => ev(st, "extensionImport.result?.extensions === 1"), 5000);
  const after = await ev(st, "settings.get()");
  assert.deepEqual(after.profiles, before.profiles);
  assert.equal(after.extensions[0].version, "1.10");
  const id = JSON.stringify(after.extensions[0].id);
  await ev(st, `settings.run("setExtension", { id: ${id}, on: false })`);
  await ev(st, `${button}.click()`);
  await until(() => ev(st, "extensionImport.result?.skipped === 1"), 5000);
  const { extensions } = await ev(st, "settings.get()");
  assert.equal(extensions.length, 1);
  assert.equal(extensions[0].enabled, false);
  await ev(st, `settings.run("removeExtension", ${id})`);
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
  assert.deepEqual(
    await ev(
      ui,
      `[...document.querySelectorAll('.card[data-key]:not([hidden]) .sub')].map(e => e.textContent).filter(s => !/^\\d+ tabs?$/.test(s))`,
    ),
    [],
    "with one profile, a card says how many tabs its Desk has",
  );
  assert.equal(
    await ev(
      ui,
      `(() => {
      const seen = [...document.querySelectorAll("#grid > .card:not([hidden])")].map((e) => e.dataset.at.match(/-?[\\d.]+/g).map(Number));
      return seen.every(([x, y], i) => !i || (x === 0 ? y > seen[i - 1][1] : y === seen[i - 1][1]));
    })()`,
    ),
    true,
    "the cards of a row stand level",
  );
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
const deskMenu = await session("/ui/desks.html");
const menuOpen = `!document.querySelector("#desks").hidden`;
const menuRows = `[...document.querySelectorAll("#list .desk b")].map((name) => name.textContent)`;
const pointerAt = (sid, type, on = "document.documentElement") =>
  ev(sid, `${on}.dispatchEvent(new PointerEvent("pointer${type}"))`);
await check("resting on the Desk button lists the Desks, those that need the user first", async () => {
  const button = `document.querySelector("#spaceBtn")`;
  await ev(ui, `send("openSpace", 0)`);
  await until(() => ev(ui, `state.space.key === 0 && !state.panel`));
  await pointerAt(ui, "enter", button);
  await until(() => ev(deskMenu, menuOpen));
  const [first, ...rest] = await ev(deskMenu, menuRows);
  assert.equal(first, "read the docs");
  assert.ok(rest.some((name) => name.startsWith("expedia")) && rest.includes("Desk"), rest.join());
  assert.equal(await ev(ui, `state.over`), false, "the page under it stays in reach");
  // On its way from the button into the menu the pointer leaves one before it reaches the other.
  await pointerAt(ui, "leave", button);
  await pointerAt(deskMenu, "enter");
  await sleep(600);
  assert.equal(await ev(deskMenu, menuOpen), true);
  await shot(deskMenu, "f6-desk-menu.png");
  await pointerAt(deskMenu, "leave");
  await until(async () => !(await ev(deskMenu, menuOpen)));
});
await check("a Desk out of sight that comes to need the user says so by itself, and opens from there", async () => {
  await agent(
    `const t = await taskSpace("sign the form"); await t.page("p1").goto("${base}/docs"); await t.handOff();`,
  );
  await until(() => ev(deskMenu, `${menuOpen} && document.querySelector("#desks").matches(".call")`));
  assert.deepEqual((await ev(deskMenu, menuRows)).sort(), ["read the docs", "sign the form"]);
  await ev(deskMenu, `[...document.querySelectorAll(".desk")].find((row) => row.innerText.includes("sign")).click()`);
  await until(() => ev(ui, `state.space.name === "sign the form"`));
  assert.equal(await ev(deskMenu, menuOpen), false);
  await ev(ui, `(send("closeSpace", state.space.key), send("openSpace", 0))`);
  await until(() => ev(ui, `state.space.key === 0`));
});
/** What a script returned. */
const result = async (script) => JSON.parse(JSON.parse((await agent(script)).split("\n")[0]).out);
/** Asks in the Desk "book a table" without waiting, as a script of its own. */
const ask = (question) =>
  result(`const task = await taskSpace("book a table"); return await task.ask(${JSON.stringify(question)});`);
/** What a script that comes later finds. */
const answer = () => result(`const task = await taskSpace("book a table"); return await task.answer();`);
const said = `document.querySelector("#said p")?.textContent`;
const attention = `[...document.querySelectorAll("#attention:not([hidden]) li")]`;
/** Takes a picture in the light and in the dark, with every transition at its end. */
const bothWays = async (sid, name) => {
  await ev(sid, `document.documentElement.classList.add("still")`);
  for (const value of ["light", "dark"]) {
    await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] }, sid);
    await sleep(200);
    await shot(sid, `${name}-${value}.png`);
  }
  await cdp.send("Emulation.setEmulatedMedia", { features: [] }, sid);
  await ev(sid, `document.documentElement.classList.remove("still")`);
};
await check(
  "an agent's question stands in the overview and on its Desk, and a later script reads the answer",
  async () => {
    await agent(`const { page } = await openTask("book a table"); await page.goto("${base}/tables");`);
    const question = "Two tables are free on Friday. Which one do you want?";
    const options = ["19:00, by the window", "20:30, in the garden", "Neither"];
    assert.deepEqual(await ask({ question, options, timeout: 0 }), { question, state: "waiting" });
    await ev(ui, `send("togglePanel")`);
    const row = `${attention}.find((row) => row.innerText.includes("book a table"))`;
    await until(() => ev(ui, `!!${row}`));
    assert.equal(await ev(ui, `${row}.querySelector(".what span").textContent`), question);
    assert.equal(await ev(ui, `${row}.querySelector("button").textContent`), "Answer");
    assert.equal(
      await ev(
        ui,
        `[...document.querySelectorAll(".card.wait")].find((c) => c.innerText.includes("book a table")).querySelector(".cb").textContent`,
      ),
      "Take over",
      "an agent that asks has not let go of the page",
    );
    await bothWays(ui, "f14-question-overview");
    await ev(ui, `${row}.click()`);
    await until(() => ev(ui, `state.space.name === "book a table" && !state.panel`));
    await until(async () => (await ev(bar, said)) === question);
    assert.equal(await ev(bar, `document.querySelector("#who").textContent`), "The agent has a question");
    assert.equal(await ev(bar, `document.querySelector("#toggle").textContent`), "Take over");
    await bothWays(bar, "f14-question");
    // The bar's view has grown with it, and holds all of it.
    assert.ok(
      await ev(
        bar,
        `(({ top, bottom }) => top > 0 && bottom < innerHeight)(document.querySelector("#bar").getBoundingClientRect())`,
      ),
    );
    await ev(bar, `[...document.querySelectorAll(".choice")].find((e) => e.textContent.startsWith("20:30")).click()`);
    await until(() => ev(bar, `document.querySelector("#said").hidden`));
    assert.deepEqual(await answer(), { question, state: "answered", answer: options[1] });
  },
);
await check("several choices, a line of text, or no answer at all", async () => {
  const send = `document.querySelector(".send")`;
  const extras = { question: "Which extras should I add?", options: ["Bread", "Olives", "Flowers"], multiSelect: true };
  await ask({ ...extras, timeout: 0 });
  await until(async () => (await ev(bar, said)) === extras.question);
  assert.equal(await ev(bar, `${send}.disabled`), true, "nothing is chosen yet");
  await ev(bar, `[...document.querySelectorAll(".choice")].slice(1).forEach((choice) => choice.click())`);
  await bothWays(bar, "f15-choices");
  await ev(bar, `${send}.click()`);
  assert.deepEqual((await answer()).answer, ["Olives", "Flowers"]);

  await ask({ question: "What name is the booking under?", timeout: 0 });
  await until(() => ev(bar, `!!document.querySelector("#said input")`));
  await ev(bar, `document.querySelector("#said input").focus()`);
  await cdp.send("Input.insertText", { text: "Osteria" }, bar);
  await bothWays(bar, "f16-text");
  await ev(bar, `${send}.click()`);
  assert.equal((await answer()).answer, "Osteria");

  await ask({ question: "Shall I go on?", timeout: 0 });
  await until(() => ev(bar, `!!document.querySelector(".dismiss")`));
  await ev(bar, `document.querySelector(".dismiss").click()`);
  assert.deepEqual(await answer(), { question: "Shall I go on?", state: "cancelled" });
});
await check("a hand-off says what for, on the Desk and in the overview, until the page is given back", async () => {
  const reason = "Sign in to your account, then give the page back.";
  await agent(`const task = await taskSpace("book a table"); await task.handOff("${reason}");`);
  await until(async () => (await ev(bar, said)) === reason);
  await bothWays(bar, "f17-reason");
  await ev(ui, `send("togglePanel")`);
  await until(() => ev(ui, `${attention}.some((row) => row.innerText.includes(${JSON.stringify(reason)}))`));
  await ev(ui, `send("togglePanel")`);
  await until(() => ev(bar, `!document.querySelector("#bar").hidden`));
  await ev(bar, `document.querySelector("#toggle").click()`);
  await until(() => ev(bar, `document.querySelector("#said").hidden && !document.querySelector("#bar").hidden`));
});
await check("a Desk that needs the user is also said on the Mac, unless Settings say not to", async () => {
  const hints = () => readFileSync(HINTS, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  const [last] = hints().slice(-1);
  assert.equal(last.title, "book a table");
  assert.equal(last.body, "Sign in to your account, then give the page back.");
  assert.equal(hints().filter(({ body }) => body.startsWith("Two tables")).length, 1, "each question is said once");

  const secret = `await taskSpace("a secret", { profileId: "Private" })`;
  await agent(`const task = ${secret}; await task.handOff("Sign in to the clinic.");`);
  const { title, body } = hints().at(-1);
  assert.deepEqual({ title, body }, { title: "Private Desk", body: "The agent needs you here" });
  await ev(ui, `send("togglePanel")`);
  await until(() => ev(ui, `state.panel?.cards.some((card) => card.profile.private)`));
  assert.doesNotMatch(await ev(ui, `JSON.stringify(state.panel) + document.body.innerText`), /secret|clinic/);
  await ev(ui, `send("closeSpace", state.panel.cards.find((card) => card.profile.private).key)`);
  await until(() => ev(ui, `!state.panel.cards.some((card) => card.profile.private)`));
  await ev(ui, `send("togglePanel")`);

  await ev(ui, `send("settings")`);
  const st = await until(() => session("/ui/settings.html"));
  const notify = `document.querySelector('[role="switch"][aria-label="Notify me"]')`;
  await until(async () => (await ev(st, `${notify}?.getAttribute("aria-checked")`)) === "true");
  await ev(st, `${notify}.scrollIntoView({ block: "center" })`);
  await bothWays(st, "f18-settings");
  await ev(st, `${notify}.click()`);
  await until(() => ev(st, `settings.get().then((s) => !s.prefs.notify)`));
  const before = hints().length;
  await ask({ question: "Still there?", timeout: 0 });
  await until(() => ev(ui, `state.counts.wait > 0`));
  assert.equal(hints().length, before);
  await ev(st, `${notify}.click()`);
  await until(() => ev(st, `settings.get().then((s) => s.prefs.notify)`));
  await agent(`const task = await taskSpace("book a table"); await task.finish({ keep: "all" });`);
  assert.equal(hints().at(-1).body, "The agent is done");
  await agent(`const task = await claimTaskSpace("book a table"); await task.finish({ keep: [] });`);
  await ev(ui, `send("closeTab")`);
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
await check("a link the pointer rests on is connected to before it is clicked", async () => {
  await go(base + "/link-away");
  const pg = await session(base + "/link-away");
  assert.equal(linked.calls, 0);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 80, y: 80 }, pg);
  await until(() => linked.calls === 1, 5000);
  assert.equal(await active(), "link-away"); // greeted, not gone to
});
await check("a page's own hint of where it will fetch from is followed", async () => {
  await go(base + "/hint-away");
  await until(() => hinted.calls === 1, 5000);
});
await check("the sites a page fetched from are greeted again as soon as the user goes back to its site", async () => {
  await go(base + "/with-picture");
  await until(() => pictures.asked === 1, 5000);
  await sleep(500); // the picture's site has hung up by now
  await go(base + "/mine-honest"); // this page fetches nothing from there
  await until(() => pictures.calls === 2, 5000);
  assert.equal(pictures.asked, 1);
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
    const strip = rect('#tabs'), tab = rect('.tab.on'), close = rect('.tab.on .x');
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
await check("a narrow sidebar scrolls the selected tab into view and keeps New Tab reachable", async () => {
  await ev(ui, "browser.send('settings','appearance')");
  st = await until(() => session("/ui/settings.html"));
  await until(() => ev(st, "typeof window.settings?.set === 'function'"));
  try {
    await ev(st, "settings.set('verticalTabs',true)");
    await waitForUi("state.strip.left > 0 && state.active === state.tabs.at(-1).id");
    const fits = `(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const list = rect('#tabs'), active = rect('.tab.on'), add = rect('#newTab');
      return active.top >= list.top && active.bottom <= list.bottom &&
        add.top === 82 && add.bottom <= list.top && list.bottom <= innerHeight &&
        rect('#spaceBtn').right < rect('#back').left && rect('#menu').right <= innerWidth;
    })()`;
    await waitForUi(fits);
    const count = await ev(ui, "state.tabs.length");
    await ev(ui, "document.querySelector('#newTab').click()");
    await waitForUi(`state.tabs.length === ${count + 1} && ${fits}`);
    await ev(ui, "document.querySelector('.tab.on .x').click()");
    await waitForUi(`state.tabs.length === ${count} && ${fits}`);
  } finally {
    await ev(st, "settings.set('verticalTabs',false)");
    await waitForUi("!state.strip.left");
    await ev(ui, "browser.send('closeTab')");
    await waitForUi("!state.tabs.some(t => t.title === 'Settings')");
  }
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
  try {
    // Page load, compositor capture and decoding run in separate processes. Wait for the actual new image.
    await until(() =>
      ev(
        ui,
        `(async () => {
    const image = document.querySelector('.current .shot:not([hidden])');
    if (!image || state.tabs.find(t => t.id === state.active)?.title !== "Ready") return false;
    await image.decode();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.drawImage(image, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return b > 220 && r + g + b < 300;
  })()`,
      )
    );
  } finally {
    await ev(ui, `document.querySelector('#boardBtn').click()`);
    await waitForUi("!state.panel");
  }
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
let pointer;
const honest = [...state.spaces.values()].find((s) => s.name === "honest");
const openAgent = async () => {
  await ev(ui, `browser.send('openSpace', ${honest.groupId})`);
  await waitForUi(`!state.panel && state.space.key === ${honest.groupId}`);
};
await check("the agent light follows control and leaves the page untouched", async () => {
  await openAgent();
  pointer = await until(() => session("/ui/cursor.html"));
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, pointer);
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  }, pointer);
  const light = `getComputedStyle(document.querySelector('.agent-light'), '::before').animationName`;
  await until(() => ev(pointer, `!document.body.hidden && ${light} === "tide"`), 5000);
  const page = await session(base + "/agent-honest");
  assert.equal(await ev(page, `document.querySelector('.agent-light, #trail') === null`), true);
  assert.equal(
    await ev(page, `navigator.permissions.query({ name: "camera" }).then(p => p.state)`),
    "denied",
    "the Agent cannot reuse a site grant from the user's own tab",
  );
  await ev(bar, `document.querySelector('#toggle').click()`);
  await until(() => ev(pointer, "document.body.hidden && !document.getAnimations().length"), 5000);
  assert.equal(
    await ev(
      ui,
      `(() => {
    const edge = getComputedStyle(document.querySelector("#frame"), "::before");
    return edge.borderBottomLeftRadius === (state.radius + 4) + "px" && edge.borderTopRightRadius === edge.borderBottomLeftRadius;
  })()`,
    ),
    true,
  );
  await ev(bar, `document.querySelector('#toggle').click()`);
  await until(() => ev(pointer, `!document.body.hidden && ${light} === "tide"`), 5000);
});
await check("the light and the agent's mark move at their pace, but only twenty times a second", async () => {
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, bar);
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  }, bar);
  for (const [sid, name] of [[pointer, "tide"], [bar, "tick"]]) {
    const moving = `document.getAnimations().find((a) => a.animationName === "${name}")`;
    await until(() => ev(sid, `!!${moving}`), 5000);
    const { steps, pace } = await ev(
      sid,
      `new Promise((done) => {
        const animation = ${moving}, from = animation.currentTime, start = performance.now(), seen = new Set();
        const reading = setInterval(() => {
          seen.add(animation.currentTime);
          const passed = performance.now() - start;
          if (passed < 1000) return;
          clearInterval(reading);
          done({ steps: seen.size, pace: (animation.currentTime - from) / passed });
        }, 4);
      })`,
    );
    assert.ok(steps > 1 && steps < 25, `${name} moved ${steps} times`);
    assert.ok(Math.abs(pace - 1) < 0.4, `${name} moved at ${pace} times its pace`);
  }
});
await check("only the arrow dips on arrival, without a flash or a lingering trail", async () => {
  await openAgent();
  // Stop only the display clock. The page still gets both mouse events immediately.
  await cdp.send("Animation.enable", {}, pointer);
  await cdp.send("Animation.setPlaybackRate", { playbackRate: 0 }, pointer);
  try {
    await agent(`const t = await taskSpace('honest'), p = t.page("p1");
      await p.mouse.move(80, 90);
      await p.mouse.click(400, 240, { label: "Check the destination" });`);
    const tail = `document.querySelector('#trail').getAnimations().length`;
    const pressing = `document.querySelector('#arrow').getAnimations()
      .some(a => a.effect.getKeyframes().some(frame => frame.transform?.startsWith('scale(')))`;
    const travel = `document.querySelector('#me').getAnimations()[0]`;
    await until(() => ev(pointer, `!!${travel}`), 5000);
    assert.equal(await ev(pointer, tail), 1);
    assert.equal(await ev(pointer, pressing), false);
    await ev(pointer, `${travel}.finish()`);
    await until(() => ev(pointer, pressing), 5000);
    assert.equal(await ev(pointer, tail), 0);
    assert.equal(
      await ev(
        pointer,
        `document.querySelector('#me').getAnimations({subtree: true})
        .some(a => a.effect.getKeyframes().some(frame => 'opacity' in frame))`,
      ),
      false,
    );
    await shot(pointer, "agent-pointer.png");
    await agent(`const t = await taskSpace('honest'), p = t.page("p1");
      await p.mouse.click(180, 70, { label: "First" });
      await p.mouse.move(510, 180, { label: "Next" });`);
    await until(() => ev(pointer, `document.querySelector("#label").textContent === "Next" && !!${travel}`));
    await ev(pointer, `${travel}.finish()`);
    await until(() => ev(pointer, `!${tail}`));
    assert.equal(await ev(pointer, pressing), false, "an interrupted click cannot press the next target");
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 }, pointer);
    await cdp.send("Animation.disable", {}, pointer);
  }
});
await check("the pointer stays readable at the window edge and respects reduced motion", async () => {
  await openAgent();
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  }, pointer);
  const [x, y] = await ev(await session(base + "/agent-honest"), "[innerWidth - 5, innerHeight - 5]");
  await agent(`const t = await taskSpace('honest'), p = t.page("p1");
    await p.mouse.move(100, 100, { label: "Find the last row" });
    await p.mouse.click(${x}, ${y}, { label: "Select the final item" });`);
  await until(() => ev(pointer, `document.querySelector('#label').textContent === "Select the final item"`), 5000);
  assert.equal(
    await ev(
      pointer,
      `(() => {
      const tag = document.querySelector('#label').getBoundingClientRect();
      const tip = document.querySelector('#me').getBoundingClientRect();
      return tag.width > 0 && tag.right < tip.x && tag.bottom < tip.y &&
        tip.x <= innerWidth && tip.y <= innerHeight && document.getAnimations().length === 0;
    })()`,
    ),
    true,
  );
  await ev(ui, `browser.send("openSpace", 0)`);
  await until(() => ev(pointer, "document.body.hidden"), 5000);
});
await check("vertical tabs leave the agent pointer aligned with the page and its controls", async () => {
  await cdp.send("Emulation.clearDeviceMetricsOverride", {}, ui);
  await ev(ui, "browser.send('settings','appearance')");
  st = await until(() => session("/ui/settings.html"));
  await until(() => ev(st, "typeof window.settings?.set === 'function'"));
  try {
    await ev(st, "settings.set('verticalTabs',true)");
    await waitForUi("state.strip.left === 240");
    await openAgent();
    await agent(`const t = await taskSpace("honest"); await t.page("p1").mouse.move(170, 85, {label: "Aligned"});`);
    await until(() => ev(pointer, "document.querySelector('#label').textContent === 'Aligned'"), 5000);
    const page = await session(base + "/agent-honest");
    const width = await ev(ui, "innerWidth");
    for (const left of [240, 56]) {
      if (left === 56) await ev(ui, "document.querySelector('#railToggle').click()");
      await waitForUi(`state.strip.left === ${left}`);
      await until(() => ev(page, `innerWidth === ${width - left - 6 - 8}`), 5000);
      await until(() => ev(pointer, `document.querySelector('#wash').offsetLeft === ${left}`), 5000);
      assert.deepEqual(
        await ev(
          pointer,
          `(() => {
        const r = document.querySelector('#me').getBoundingClientRect();
        return [r.x, r.y, state.barX];
      })()`,
        ),
        [left + 4 + 170, 46 + 4 + 85, (width - 6 + left) / 2],
      );
      const place = `(({ x, y, width, height }) => [x, y, width, height])`;
      assert.deepEqual(
        await ev(pointer, `${place}(document.querySelector('#wash').getBoundingClientRect())`),
        await ev(ui, `${place}(document.querySelector('#frame').getBoundingClientRect())`),
        "the light lies on the page's frame, not over the toolbar",
      );
    }
  } finally {
    await ev(st, "settings.set('verticalTabs',false)");
    await ev(ui, "browser.send('openSpace',0)");
  }
});
await check(
  "disabling one Desk stops its running script and blocks takeover without affecting its neighbours",
  async () => {
    await ev(ui, "browser.send('settings','agents')");
    st = await until(() => session("/ui/settings.html"));
    const control = `document.querySelector('#agents [data-desk="${honest.groupId}"]')`;
    await until(() => ev(st, `${control}?.getAttribute('aria-checked') === 'true'`), 5000);
    const page = await session(base + "/agent-honest");
    const running = agent(`const d=await taskSpace("honest"), p=d.page("p1");
    await p.evaluate(()=>document.body.dataset.running="yes");
    await p.waitForTimeout(12000);
    await p.evaluate(()=>document.body.dataset.running="finished");`);
    await until(() => ev(page, "document.body.dataset.running === 'yes'"), 5000);
    await ev(st, `${control}.click()`);
    await until(() => honest.agentBlocked && honest.ownership === "user", 5000);
    assert.match(await running, /disabled agent access|禁止 Agent/);
    assert.equal(await ev(st, `${control}.getAttribute("aria-checked")`), "false");
    assert.equal(
      await ev(st, `document.querySelector('#agents [data-desk="0"]').getAttribute("aria-checked")`),
      "true",
    );
    const denied = await agent(
      `const d=await taskSpace(${honest.id}); await d.page("p1").evaluate(()=>document.body.dataset.running="reclaimed");`,
    );
    assert.match(denied, /"exit":1/);
    assert.equal(await ev(page, "document.body.dataset.running"), "yes");
    const other = await agent(
      `const d=await taskSpace("independent"); await d.page("p1").goto("${base}/independent"); console.log(await d.page("p1").title());`,
    );
    assert.match(other, /independent/);
    await ev(st, `${control}.click()`);
    await until(() => !honest.agentBlocked, 5000);
    assert.equal(honest.ownership, "user");
    assert.equal(await ev(page, "document.body.dataset.running"), "yes");
  },
);
console.log(`${passed} checks passed; pictures in ${OUT}`);
await close();
site.close();
process.exit(process.exitCode || 0);
