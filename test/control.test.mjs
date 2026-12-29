// Real browser, real interface. Run: node --test test/control.test.mjs
// Tests the Electron build when one is installed (its window stays hidden), otherwise Chromium with the extension
// (DAYBREAK_ARGS=--headless=new to show no window). DAYBREAK_ENGINE=chrome|electron picks one.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import { PassThrough } from "node:stream";
const home = mkdtempSync(join(tmpdir(), "daybreak-test-"));
process.env.DAYBREAK_HOME = home;
const { PIPE, PipeCdp } = await import("../src/cdp.mjs");
const { createCore } = await import("../src/core.mjs");
const { app, paths, browserBinary, electronBinary, engine, browserEnv } = await import("../src/paths.mjs");
const { sleep, until } = await import("./harness.mjs");
const ELECTRON = engine() === "electron";
const SHELL = join(app, "shell");
let chrome, cdp, core, site, base, userTab, arrive;
const state = { spaces: new Map(), nextId: 1, infos: new Map(), openers: new Map(), runs: 0, startedAt: Date.now() };

/** Run an agent script the way the CLI does. */
function agent(script) {
  const c = new PassThrough();
  let text = "";
  let exit, conn;
  const done = new Promise((ok) => {
    conn = Object.assign(c, {});
    conn.end = (d) => {
      if (d) conn.onreply(d);
      ok({ text, exit });
    };
    const write = conn.write.bind(conn);
    conn.onreply = (d) => {
      for (const l of String(d).split("\n").filter(Boolean)) {
        const m = JSON.parse(l);
        text += (m.out || "") + (m.err || "");
        if (m.exit !== undefined) exit = m.exit;
      }
    };
    core.connect(conn);
    write(JSON.stringify({ script, cwd: app }) + "\n");
    conn.write = (d) => {
      conn.onreply(d);
      return true;
    };
  });
  return done;
}
const json = async (script) => {
  const r = await agent(script);
  const l = r.text.split("\n").find((l) => l.startsWith("@"));
  assert.ok(l, "script failed: " + r.text);
  return JSON.parse(l.slice(1));
};
const out =
  "const out=(v)=>console.log('@'+JSON.stringify(v));const attempt=async(f)=>{try{return {ok:await f()}}catch(e){return {error:e.message}}};";
const attachTo = async (find) => {
  const t = (await cdp.send("Target.getTargets")).targetInfos.find(find);
  return t && (await cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).sessionId;
};
const evalIn = async (sid, expression) => {
  const r = await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sid);
  assert.ok(!r.exceptionDetails, r.exceptionDetails?.exception?.description);
  return r.result.value;
};
/** Where the daemon's calls are answered: the extension's worker, or the Electron app's bridge page. Both offer `self.spaces`. */
const control = () =>
  attachTo((
    t,
  ) => (ELECTRON
    ? t.type === "page" && t.url.endsWith("/shell/bridge.html")
    : t.type === "service_worker" && t.url.endsWith("/sw.js"))
  );
async function user(type, match) { // what the user's own controls send
  if (type === "ungroup" && ELECTRON) return;
  const r = await evalIn(
    await control(),
    `(async()=>{const t=(await self.spaces.state()).find(t=>(t.url||'').includes(${
      JSON.stringify(match)
    }));if(!t)return 'no tab';if(${
      JSON.stringify(type)
    }==='ungroup')await chrome.tabs.ungroup(t.tabId);else self.agentHost(JSON.stringify({type:${
      JSON.stringify(type)
    },tabId:t.tabId,groupId:t.groupId}));return 'ok'})()`,
  );
  assert.equal(r, "ok");
  await sleep(500);
}
const ui = () => attachTo((t) => t.type === "page" && t.url.includes("/shell/ui/shell.html"));
const bar = () => attachTo((t) => t.type === "page" && t.url.includes("/shell/ui/bar.html"));
/** The width and height of a PNG, and the colour of one point in it, counted from the far corner if negative. */
const lookAt = async (base64, x, y) =>
  evalIn(
    await ui(),
    `new Promise((ok, fail) => {
      const image = new Image();
      image.onerror = fail;
      image.onload = () => {
        const ctx = document.createElement("canvas").getContext("2d");
        const { naturalWidth: width, naturalHeight: height } = image;
        ctx.drawImage(image, ${x < 0 ? `${-x} - width` : -x}, ${y < 0 ? `${-y} - height` : -y});
        ok([width, height, ...ctx.getImageData(0, 0, 1, 1).data]);
      };
      image.src = "data:image/png;base64,${base64}";
    })`,
  );
/** Paints the far corner of a page. The page's own background would not do: it also fills what a small page leaves free. */
const redCorner =
  `()=>{document.body.innerHTML='<p style="position:fixed;right:0;bottom:0;margin:0;padding:20px;background:red">'}`;
before(async () => {
  site = http.createServer((q, r) => {
    if (q.url === "/late.js") return void (arrive = () => r.end());
    // A page that waits for a script in its head has nothing to draw yet, so a picture of it does not come.
    if (q.url.startsWith("/undrawn")) {
      return r.setHeader("content-type", "text/html").end("<script src=late.js></script>");
    }
    if (q.url === "/login") r.setHeader("Set-Cookie", ["sid=SECRET123; HttpOnly; Path=/"]);
    r.setHeader("content-type", "text/html");
    r.end(
      `<title>${q.url}</title><h1>${
        /SECRET123/.test(q.headers.cookie || "") ? "logged in" : "logged out"
      }</h1><a id=pop target=_blank href="/popup">pop</a>`,
    );
  });
  await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${site.address().port}`;
  const stdio = ["ignore", "ignore", "ignore", "pipe", "pipe"];
  chrome = ELECTRON
    ? spawn(electronBinary(), [SHELL, PIPE], {
      env: browserEnv({ DAYBREAK_HIDDEN: "1", DAYBREAK_PROFILE: join(home, "electron-profile") }),
      stdio,
    })
    : spawn(browserBinary(), [
      `--user-data-dir=${paths.profile}`,
      PIPE,
      "--enable-unsafe-extension-debugging",
      "--no-first-run",
      "--password-store=basic",
      "--use-mock-keychain",
      ...(process.env.DAYBREAK_ARGS?.split(" ").filter(Boolean) || []),
      base + "/login",
    ], { stdio });
  cdp = new PipeCdp(chrome.stdio[3], chrome.stdio[4]);
  core = createCore({ cdp, state, log() {}, extDir: join(app, "ext"), shell: ELECTRON ? SHELL : null });
  await core.ready;
  if (ELECTRON) {
    // The shell document can exist before its scripts and the first tab are ready.
    const shell = await until(ui);
    await until(() => evalIn(shell, "state?.tabs.some(t => t.id === state.active)"));
    await evalIn(
      shell,
      `(document.querySelector('#url').value=${
        JSON.stringify(base + "/login")
      }, document.querySelector('#address').requestSubmit())`,
    );
  }
  userTab = await until(async () => {
    const { targetInfos } = await cdp.send("Target.getTargets");
    return targetInfos.find((t) => t.type === "page" && t.url === base + "/login" && t.title === "/login")?.targetId;
  });
});
after(async () => {
  await core.dispose();
  chrome.kill("SIGKILL");
  site.close();
  await sleep(300);
  rmSync(home, { recursive: true, force: true });
});

test("the browser opens no network port", { skip: process.platform !== "linux" }, () => {
  assert.doesNotMatch(execFileSync("ss", ["-ltnp"], { encoding: "utf8" }), new RegExp(`pid=${chrome.pid},`));
});
test("an agent uses the user's login but cannot see or reach the user's tabs", async () => {
  const r = await json(`${out} const t=await taskSpace('iso'); const p=t.page('p1'); await p.goto('${base}/agent');
    out({h1:await p.evaluate(()=>document.querySelector('h1').textContent), targets:(await t.cdp('Target.getTargets')).targetInfos.map(x=>x.url),
      attach:await attempt(()=>t.cdp('Target.attachToTarget',{targetId:'${userTab}',flatten:true})), close:await attempt(()=>t.cdp('Target.closeTarget',{targetId:'${userTab}'})), info:await attempt(()=>t.cdp('Target.getTargetInfo',{targetId:'${userTab}'})), viaPage:await attempt(()=>p.cdp('Target.attachToTarget',{targetId:'${userTab}',flatten:true}))})`);
  assert.equal(r.h1, "logged in");
  assert.deepEqual(r.targets, [base + "/agent"]);
  for (const k of ["attach", "close", "info", "viaPage"]) assert.match(r[k].error ?? "", /No target/, k);
  assert.ok((await cdp.send("Target.getTargets")).targetInfos.some((t) => t.targetId === userTab));
});
test("an agent cannot read cookies, reach local files, or control the browser", async () => {
  const r = await json(
    `${out} const t=await taskSpace('deny'); const p=t.page('p1'); await p.goto('${base}/agent'); const res={};
    for (const [m,a] of [['Network.getAllCookies',{}],['Network.getCookies',{}],['Storage.getCookies',{}],['Network.clearBrowserCookies',{}],['Page.navigate',{url:'file:///etc/passwd'}],['Page.navigate',{url:' \\tfi\\nle:///etc/passwd'}],['Page.navigate',{url:'chrome://settings'}],['Page.navigate',{url:'view-source:http://x'}],['Browser.close',{}],['Extensions.loadUnpacked',{path:'/tmp'}],['Fetch.enable',{}],['Target.createTarget',{url:'http://x'}],['Target.attachToBrowserTarget',{}],['Target.exposeDevToolsProtocol',{}],['Target.createBrowserContext',{}]]) { res['page '+m+JSON.stringify(a)]=await attempt(()=>p.cdp(m,a)); res['root '+m+JSON.stringify(a)]=await attempt(()=>t.cdp(m,a)); }
    res.tab=await attempt(async()=>{ const x=await globalThis.daybreakHost.createTab('file:///etc/passwd'); if(x.error) throw new Error(x.error) }); out(res)`,
  );
  for (const [k, v] of Object.entries(r)) assert.ok(v.error, `${k} should be refused, got ${JSON.stringify(v)}`);
});
test("network events carry no HttpOnly cookies", async () => {
  const r = await json(
    `${out} const t=await taskSpace('net'); const p=t.page('p1'); await p.goto('${base}/a'); await p.cdp('Network.enable'); await p.goto('${base}/login'); await p.waitForTimeout(300); out(JSON.stringify(await p.events()).includes('SECRET123'))`,
  );
  assert.equal(r, false);
});
test("a script's output arrives whole, and what it returns comes last", async () => {
  const long = await agent(`console.log("x".repeat(400000)); return { done: true };`);
  assert.equal(long.exit, 0);
  assert.equal(long.text, "x".repeat(400000) + '\n{"done":true}\n');
});
test("a goal's Desk is picked up again in a later reply, also after it was finished with a kept Page", async () => {
  const open = async (id) =>
    JSON.parse(
      (await agent(
        `const { task, page } = await openTask("pick up", ${id}); return { id: task.spaceId, url: await page.url() };`,
      )).text,
    );
  const { id } = await open();
  await agent(`const t = await taskSpace(${id}); await t.page("p1").goto("${base}/kept");`);
  assert.deepEqual(await open(id), { id, url: base + "/kept" });
  await agent(`const t = await taskSpace(${id}); await t.finish({ keep: ["p1"] });`);
  assert.deepEqual(await open(id), { id, url: base + "/kept" });
  await agent(`const t = await taskSpace(${id}); await t.finish({ keep: [] });`);
  assert.notEqual((await open(id)).id, id);
  await agent(`const { task } = await openTask("pick up"); await task.finish({ keep: [] });`);
});
test("a takeover stops the agent at once, and only the user can give control back", async () => {
  await json(`${out} const t=await taskSpace('own'); await t.page('p1').goto('${base}/own'); out(1)`);
  const running = agent(
    `const t=await taskSpace('own'); const p=t.page('p1'); for(let i=0;i<100;i++){ await p.evaluate(()=>{window.n=(window.n||0)+1}); await p.waitForTimeout(100) } console.log('finished')`,
  );
  await sleep(800);
  await user("toggle", "/own");
  const r = await running;
  assert.notEqual(r.exit, 0);
  assert.match(r.text, /Control of this task space is with the user/);
  const back = await agent(
    `await takeOverTaskSpace('own'); const t=await taskSpace('own'); console.log(await t.page('p1').title())`,
  );
  assert.match(back.text, /Control of this task space is with the user/);
  const claim = await agent(`const t=await claimTaskSpace('own'); console.log('CLAIMED')`);
  assert.doesNotMatch(claim.text, /CLAIMED/);
  await user("toggle", "/own");
  assert.equal(await json(`${out} const t=await taskSpace('own'); out(await t.page('p1').title())`), "/own");
});
test("a script that was switching tabs when the user took over is told so, not that its tab is gone", async () => {
  await json(
    `${out} const t=await taskSpace('swap'); await t.page('p1').goto('${base}/swap-a'); await (await t.newPage()).goto('${base}/swap-b'); out(1)`,
  );
  const running = agent(
    `const t=await taskSpace('swap'); const [a,b]=await t.pages(); for(let i=0;i<40000;i++) await (i%2?a:b).evaluate(()=>1); console.log('finished')`,
  );
  await sleep(800);
  await user("toggle", "/swap-a");
  const r = await running;
  assert.notEqual(r.exit, 0);
  assert.match(r.text, /Control of this task space is with the user/);
});
test("a takeover stops a script that is reading several pages", async () => {
  await json(`${out} const t=await taskSpace('many'); await t.page('p1').goto('${base}/many'); out(1)`);
  const running = agent(
    `const t=await taskSpace('many'); await readPages(t, Array(5000).fill('${base}/several'), (p)=>p.title()); console.log('finished')`,
  );
  await sleep(1000);
  await user("toggle", "/many");
  const r = await running;
  assert.notEqual(r.exit, 0);
  assert.doesNotMatch(r.text, /finished/);
  assert.match(r.text, /Control of this task space is with the user|manual_takeover/);
});
test("nothing the user does while in control reaches a running script", async () => {
  await json(`${out} const t=await taskSpace('quiet'); await t.page('p1').goto('${base}/quiet'); out(1)`);
  const s = [...state.spaces.values()].find((s) => s.name === "quiet");
  const targetId = [...s.tabs.keys()][0];
  const running = agent(
    `const t=await taskSpace('quiet'); const p=t.page('p1'); await p.cdp('Runtime.enable'); const seen=[]; process.on('message',(m)=>seen.push(JSON.stringify(m))); await new Promise(r=>setTimeout(r,2500)); console.log('@'+JSON.stringify([seen.join('').includes('USERSECRET'),seen.join('').includes('BEFORE')]))`,
  );
  await sleep(1000);
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Runtime.evaluate", { expression: "console.log('BEFORE')" }, sessionId);
  await sleep(100); // the script does hear the page until then
  await user("toggle", "/quiet");
  await cdp.send("Runtime.evaluate", { expression: "console.log('USERSECRET')" }, sessionId);
  const r = await running;
  assert.match(r.text, /@\[false,true\]/);
});
/** Answers what an agent has asked in a Desk as the control bar does, or dismisses it. */
const reply = async (desk, answer) =>
  evalIn(
    await control(),
    `self.agentHost(${
      JSON.stringify(JSON.stringify({ type: "reply", spaceId: desk.id, question: desk.question.id, answer }))
    })`,
  );
test("a question outlives the script that asked it, and is asked once", { skip: !ELECTRON }, async () => {
  const which = `{ question: "Which one?", options: ["left", "right"], timeout: 0 }`;
  const asks = `${out} const t=await taskSpace('asks'); out(await t.ask(${which}))`;
  assert.deepEqual(await json(asks), { question: "Which one?", state: "waiting" });
  const desk = [...state.spaces.values()].find((s) => s.name === "asks");
  assert.equal(desk.ownership, "agent", "the agent may work on meanwhile");
  assert.equal((await json(asks)).state, "waiting");
  assert.equal(desk.question.id, 1, "a script that is run again does not ask again");
  await reply(desk, "neither of these");
  assert.equal(desk.question.state, "waiting", "only one of the options is an answer");
  await reply(desk, "right");
  const read = `${out} const t=await taskSpace('asks'); out(await t.answer())`;
  assert.deepEqual(await json(read), { question: "Which one?", state: "answered", answer: "right" });
  assert.equal((await json(read)).answer, "right", "it can be read again");
  await json(asks);
  assert.equal(desk.question.id, 2, "once read, the same words are a new question");
});
test(
  "a waiting script gets the answer at once, and takeover or stop withdraws the question",
  { skip: !ELECTRON },
  async () => {
    await json(`${out} const t=await taskSpace('waits'); await t.page('p1').goto('${base}/waits'); out(1)`);
    const desk = [...state.spaces.values()].find((s) => s.name === "waits");
    const asking = (question) =>
      agent(`const t=await taskSpace('waits'); return await t.ask({ question: "${question}" });`);
    const named = asking("Whose name?");
    await until(() => desk.question);
    await reply(desk, "mine");
    assert.match((await named).text, /"state":"answered","answer":"mine"/);

    const taken = asking("Shall I pay?");
    await until(() => desk.question.id === 2);
    await user("toggle", "/waits");
    assert.match((await taken).text, /Control of this task space is with the user/);
    assert.equal(desk.question.state, "cancelled");
    const locked = await agent(
      `const t=await taskSpace('waits'); await t.ask({ question: "And now?" }); console.log('ASKED')`,
    );
    assert.doesNotMatch(locked.text, /ASKED/);
    await user("toggle", "/waits");
    assert.equal(await json(`${out} const t=await taskSpace('waits'); out((await t.answer()).state)`), "cancelled");

    const stopped = asking("One more thing?");
    await until(() => desk.question.id === 3);
    await user("stop", "/waits");
    assert.match((await stopped).text, /用户停止了任务|The user stopped the task/);
    assert.equal(desk.question.state, "cancelled");
  },
);
test("what a Desk was handed over for is said until control changes again", { skip: !ELECTRON }, async () => {
  const handOff = `const t=await taskSpace('handed'); await t.handOff("Sign in, please.");`;
  await json(`${out} const t=await taskSpace('handed'); await t.page('p1').goto('${base}/handed'); out(1)`);
  const desk = [...state.spaces.values()].find((s) => s.name === "handed");
  await agent(handOff);
  assert.deepEqual([desk.ownership, desk.reason], ["agentDelegatedToUser", "Sign in, please."]);
  await user("toggle", "/handed");
  assert.deepEqual([desk.ownership, desk.reason], ["agent", ""]);
  await agent(handOff);
  await user("stop", "/handed");
  assert.deepEqual([desk.ownership, desk.reason], ["user", ""]);
});
test("what cannot be asked is refused with what would be", { skip: !ELECTRON }, async () => {
  const refused = (question) =>
    json(`${out} const t=await taskSpace('asks'); out((await attempt(() => t.ask(${question}))).error)`);
  assert.match(await refused(`{ question: "" }`), /question must be text/);
  assert.match(await refused(`{ question: "Which?", options: ["only"] }`), /options must be 2 to 8/);
  assert.match(await refused(`{ question: "Which?", choices: ["a", "b"] }`), /does not know "choices"/);
  assert.match(await refused(`{ question: "Which?", timeout: "30s" }`), /timeout must be a number/);
  await agent(`const t=await taskSpace('asks'); await t.finish({ keep: [] })`);
});
test("stop kills the running script and tells the agent why", async () => {
  await json(`${out} const t=await taskSpace('stopme'); await t.page('p1').goto('${base}/stopme'); out(1)`);
  const running = agent(
    `const t=await taskSpace('stopme'); await t.page('p1').title(); await new Promise(r=>setTimeout(r,20000)); console.log('finished')`,
  );
  await sleep(800);
  await user("stop", "/stopme");
  const r = await running;
  assert.equal(r.exit, 1);
  assert.match(r.text, /用户停止了任务「stopme」|The user stopped the task "stopme"/); // in the language of the machine
  assert.doesNotMatch(r.text, /finished/);
});
test("the user can hand one of their own tabs to an agent, and take it back", async () => {
  await user("toggle", "/login");
  const spaces = await json(`${out} out((await listTaskSpaces()).map(s=>s.name+':'+s.ownership))`);
  assert.ok(spaces.includes("/login:agent"), spaces.join());
  assert.equal(
    await json(
      `${out} const t=await taskSpace('/login'); const p=await t.adopt((await t.tabs())[0].page); out(await p.evaluate(()=>document.title))`,
    ),
    "/login",
  );
  await user("ungroup", "/login");
  if (!ELECTRON) {
    assert.ok(
      !(await json(`${out} out((await listTaskSpaces()).map(s=>s.name))`)).includes("/login"),
      "dragging the tab out of the group takes it back",
    );
  }
});
test("a popup joins the agent's task", async () => {
  const r = await json(
    `${out} const t=await taskSpace('pop'); const p=t.page('p1'); await p.goto('${base}/pop'); await p.click('loc=css:#pop');
    // A new tab has no address until its page process is there, which takes a busy machine a while.
    const end=Date.now()+10000; let urls; do { await p.waitForTimeout(100); urls=(await t.tabs()).map(x=>x.url); } while ((urls.length<2 || urls.includes('')) && Date.now()<end); out(urls)`,
  );
  assert.deepEqual(r.sort(), [base + "/pop", base + "/popup"]);
});
test("a snapshot names an element only by what no other element on the page answers to", async () => {
  const shown = await json(
    `${out} const t=await taskSpace('names'); const p=t.page('p1'); await p.goto('${base}/names'); await p.evaluate(() => {
      document.body.innerHTML = '<a href="/one">First</a><a href="/two">Second</a><a href="/two">Third</a>' +
        '<button>Send</button><button>Save</button><button>Save</button><div></div><iframe src="/framed"></iframe>';
      document.querySelector('div').attachShadow({ mode: 'open' }).innerHTML = '<a href="/three">Fourth</a><button>Hide</button>';
    }); await p.waitForTimeout(500); out(await p.snapshot())`,
  );
  const locator = (label) =>
    shown.split("\n").find((line) => line.includes(label)).match(/loc=(.+?)(?:, url=|\]$)/)?.[1];
  assert.equal(locator('link "First"'), "href:/one");
  assert.equal(locator('link "Second"'), undefined, "two links lead there");
  assert.equal(locator('link "Fourth"'), "href:/three", "in a shadow root");
  assert.equal(locator('button "Send"'), 'role:button[name="Send"]');
  assert.equal(locator('button "Save"'), undefined, "two buttons are called that");
  assert.equal(locator('button "Hide"'), 'role:button[name="Hide"]');
  assert.equal(locator('link "pop"'), "css:#pop", "in a frame");
});
/** What a snapshot shows of a page with this body, without the line about the Desk. Refs are left out: they only count. */
const seen = async (name, body, options = {}) => {
  const shown = await json(
    `${out} const t=await taskSpace('${name}'); const p=t.page('p1'); await p.goto('${base}/plans');
    await p.evaluate((body) => { document.title = 'Plans'; document.body.innerHTML = body; }, ${JSON.stringify(body)});
    out(await p.snapshot(${JSON.stringify(options)}))`,
  );
  return shown.trimEnd().split("\n").slice(1).map((line) => line.replace(/ref=\d+(, )?/, "").replace(/ \[\]$/, ""));
};
test("of a page that is gone only the numbers of its refs are kept", async () => {
  const [id, old, kept] = await json(
    `${out} const t=await taskSpace('refs'); const p=t.page('p1'); const ref=(text)=>'@'+/ref=(\\d+)/.exec(text)[1]; await p.goto('${base}/many');
    await p.evaluate(() => { document.body.innerHTML = Array.from({ length: 500 }, (_, i) => '<button>Button ' + i + '</button>').join(''); });
    const old=ref(await p.snapshot({ scope: 'full_page' })); await p.goto('${base}/few');
    out([t.spaceId ?? t.id, old, ref(await p.snapshot())])`,
  );
  // Told apart in a later script too, which has only what was written down.
  const later = await json(
    `${out} const t=await taskSpace('refs'); const p=t.page('p1');
    out([await attempt(() => p.hover('${old}')), await attempt(() => p.hover('@99999')), await attempt(() => p.hover('${kept}'))])`,
  );
  assert.match(later[0].error, /^Stale ref/);
  assert.match(later[1].error, /^Unknown ref/);
  assert.equal(later[2].error, undefined);
  const folder = join(home, "sdk-state");
  const files = readdirSync(folder).filter((name) => name.startsWith(`space-${id}@`));
  assert.equal(files.length, 1);
  assert.ok(statSync(join(folder, files[0])).size < 2000, "every step reads this file");
});
test("a snapshot says everything once", async () => {
  const long = "All of a long note. ".repeat(15).trim();
  assert.deepEqual(
    await seen(
      "once",
      `<input aria-label="City" value="Taipei"><textarea aria-label="Note">${long}</textarea>
      <ul><li><a href="/one">First</a></li><li>Only words</li></ul>
      <table><tr><td>7</td><td><b>In</b> <i>stock</i></td><td></td><td><input type="checkbox" aria-label="Pick"></td></tr></table>`,
    ),
    [
      `root [url=${base}/plans]`,
      ` textbox "City" value="Taipei" [loc=role:textbox[name="City"]]`,
      ` textbox "Note" value=${JSON.stringify(long.slice(0, 200))} [loc=role:textbox[name="Note"]]`,
      `  container: ${JSON.stringify(long)}`,
      " list",
      `  link "First" [loc=href:/one]`,
      `  listitem: "Only words"`,
      " table",
      "  row",
      `   cell "7"`,
      `   cell "In stock"`,
      "   cell",
      "   cell",
      `    checkbox "Pick" [loc=role:checkbox[name="Pick"]]`,
    ],
  );
  assert.deepEqual(await seen("title", "Plans"), [`root [url=${base}/plans]`, ` "Plans"`], "the title is not shown");
});
test("a snapshot shows where every link leads", async () => {
  assert.deepEqual(
    await seen(
      "links",
      `<a href="/two">Second</a><a href="/two">Third</a><a href="four?x=1">Fourth</a><a id="here" href="/plans">Here</a>
      <a id="part" href="#part">Part</a><a href="#">Nothing</a><a id="away" href="https://example.com/a">Away</a>`,
    ),
    [
      `root [url=${base}/plans]`,
      " container",
      `  link "Second" [url=/two]`,
      `  link "Third" [url=/two]`,
      `  link "Fourth" [url=/four?x=1]`,
      `  link "Here" [loc=css:#here, url=/plans]`,
      `  link "Part" [loc=css:#part, url=#part]`,
      `  link "Nothing" [loc=role:link[name="Nothing"]]`,
      `  link "Away" [loc=css:#away, url=https://example.com/a]`,
    ],
  );
});
test("a snapshot of the view leaves out signs that belong to something off screen", async () => {
  const page = `<style>h2::before { content: "§" }</style><h2>Near</h2><p style="height: 4000px"></p><h2>Far</h2>`;
  const shows = async (name, options) => (await seen(name, page, options)).filter((line) => /§|Near|Far/.test(line));
  assert.deepEqual(await shows("view"), [` heading "§Near"`]);
  assert.deepEqual(await shows("whole", { scope: "full_page" }), [` heading "§Near"`, ` heading "§Far"`]);
});

// ---- the control bar in the page and the Desk panel ----
const sw = async (expr) => {
  const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{ type: "service_worker" }] });
  const { sessionId } = await cdp.send("Target.attachToTarget", {
    targetId: targetInfos.find((t) => t.url.endsWith("/sw.js")).targetId,
    flatten: true,
  });
  return (await cdp.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }, sessionId))
    .result.value;
};
const attach = async (match) => {
  const t = (await cdp.send("Target.getTargets")).targetInfos.find((t) => t.type === "page" && t.url.includes(match));
  return t && (await cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).sessionId;
};
const ev = async (sid, expression) =>
  (await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sid)).result.value;
const owner = (name) => [...state.spaces.values()].find((s) => s.name === name)?.ownership;
/** The bar's buttons live in a closed shadow root: scripts in the page cannot find them, the debugger can. */
async function barButton(sid, act) {
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true }, sid);
  let found;
  (function walk(n) {
    const a = n.attributes || [];
    if (n.nodeName === "BUTTON" && a[a.indexOf("data-act") + 1] === act && a.includes("data-act")) found = n;
    for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) walk(c);
  })(root);
  if (!found) return null;
  const { object } = await cdp.send("DOM.resolveNode", { nodeId: found.nodeId }, sid);
  const [x, y] = (await cdp.send("Runtime.callFunctionOn", {
    objectId: object.objectId,
    functionDeclaration: "function(){const r=this.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}",
    returnByValue: true,
  }, sid)).result.value;
  return x || y ? { x, y } : null;
}
test("the bar in an agent's page takes over on a real click, and a script in the page cannot press it", {
  skip: ELECTRON,
}, async () => {
  await json(`${out} const t=await taskSpace('bar'); await t.page('p1').goto('${base}/bar'); out(1)`);
  await sleep(400);
  const sid = await attach("/bar");
  const at = await barButton(sid, "toggle");
  assert.ok(at, "the bar is shown");
  assert.equal(
    await ev(
      sid,
      `(()=>{const e=document.elementFromPoint(${at.x},${at.y}); for (const n of document.querySelectorAll('*')) { n.click(); n.dispatchEvent(new MouseEvent('click',{bubbles:true,composed:true,clientX:${at.x},clientY:${at.y}})); } return [!!e.shadowRoot, e.hasAttribute('aria-hidden')]})()+''`,
    ),
    "false,true",
  );
  await sleep(400);
  assert.equal(owner("bar"), "agent");
  const shot = await json(
    `${out} const t=await taskSpace('bar'); const s=await (await t.page('p1').snapshot()); out(JSON.stringify(s))`,
  );
  assert.doesNotMatch(shot, /Take over|Agent is in control/, "the agent does not read the bar as part of the page");
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 }, sid);
  }
  await sleep(500);
  assert.equal(owner("bar"), "agentDelegatedToUser");
  assert.match(
    (await agent(`const t=await taskSpace('bar'); console.log(await t.page('p1').title())`)).text,
    /Control of this task space is with the user/,
  );
  const stop = await barButton(sid, "stop");
  for (const type of ["mousePressed", "mouseReleased"]) {
    await cdp.send("Input.dispatchMouseEvent", { type, x: stop.x, y: stop.y, button: "left", clickCount: 1 }, sid);
  }
  await sleep(500);
  assert.equal(owner("bar"), "user");
  assert.equal(await barButton(sid, "toggle"), null, "a finished Desk shows no bar");
});
test("the Desk panel lists every Desk, and opens, adds and closes them", { skip: ELECTRON }, async () => {
  await json(`${out} const t=await taskSpace('panel one'); await t.page('p1').goto('${base}/one'); out(1)`);
  const open = async () => {
    await sw(
      `(async()=>{const t=(await chrome.tabs.query({})).find(t=>(t.url||'').includes('/login'));await togglePanel(t)})()`,
    );
    await sleep(900);
    return attach("/spaces.html");
  };
  let sid = await open();
  const names = await ev(sid, `[...document.querySelectorAll('.name')].map(n=>n.textContent).join('|')`);
  assert.match(names, /^Desk\|/);
  assert.match(names, /panel one/);
  assert.equal(await ev(sid, `document.querySelector('#count').textContent`), `${names.split("|").length} space(s)`);
  assert.ok(
    (await ev(sid, `[...document.querySelectorAll('.card.agent .name')].map(n=>n.textContent).join('|')`)).split("|")
      .includes("panel one"),
  );
  assert.equal(await ev(sid, `document.querySelector('.card.current .name').textContent`), "Desk");
  await ev(
    sid,
    `[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent==='panel one').click()`,
  );
  await sleep(700);
  assert.equal(await attach("/spaces.html"), undefined, "choosing a Desk closes the panel");
  assert.equal(
    await sw(`(async()=>(await chrome.tabs.query({})).find(t=>(t.url||'').includes('/one')).active)()`),
    true,
  );
  sid = await open();
  await ev(sid, `document.querySelector('.card.add').click()`);
  await sleep(1200);
  const mine = [...state.spaces.values()].find((s) => /^Desk \d+$/.test(s.name));
  assert.equal(mine?.ownership, "user");
  assert.equal(mine.createdBy, "user");
  sid = await open();
  await ev(
    sid,
    `[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent==='panel one').querySelector('.x').click()`,
  );
  await sleep(900);
  assert.equal(owner("panel one"), undefined);
  assert.equal(await sw(`(async()=>(await chrome.tabs.query({})).some(t=>(t.url||'').includes('/one')))()`), false);
  assert.doesNotMatch(
    await ev(sid, `[...document.querySelectorAll('.name')].map(n=>n.textContent).join('|')`),
    /panel one/,
  );
});

// ---- the Electron build: its own interface is pages too, and must be out of an agent's reach ----
const names = (sid) => evalIn(sid, `[...document.querySelectorAll('.card .name')].map(n=>n.textContent).join('|')`);
test("an agent cannot see or reach the browser's own pages", { skip: !ELECTRON }, async () => {
  const own = (await cdp.send("Target.getTargets")).targetInfos.filter((t) =>
    t.url.includes("/shell/") && !t.url.includes("/newtab.html")
  );
  assert.equal(own.length, 5, "tab strip, control bar, Desk menu, agent pointer and bridge");
  const r = await json(
    `${out} const t=await taskSpace('walls'); const p=t.page('p1'); await p.goto('${base}/walls'); const res={urls:(await t.cdp('Target.getTargets')).targetInfos.map(x=>x.url)};
    for (const id of ${
      JSON.stringify(own.map((t) => t.targetId))
    }) for (const m of ['Target.attachToTarget','Target.getTargetInfo','Target.closeTarget']) { res[m+id]=await attempt(()=>t.cdp(m,{targetId:id,flatten:true})); res['page '+m+id]=await attempt(()=>p.cdp(m,{targetId:id,flatten:true})); }
    res.nav=await attempt(()=>p.goto(${JSON.stringify("file://" + join(SHELL, "ui", "shell.html"))})); out(res)`,
  );
  assert.ok(r.urls.includes(base + "/walls") && r.urls.every((u) => u.startsWith(base)), r.urls.join());
  delete r.urls;
  for (const [k, v] of Object.entries(r)) assert.ok(v.error, `${k} should be refused, got ${JSON.stringify(v)}`);
  assert.equal(
    await evalIn(await attachTo((t) => t.url.includes("/walls")), "typeof window.browser + typeof window.bridge"),
    "undefinedundefined",
    "a website gets none of the interface's powers",
  );
});
test("the control bar takes over, hands back and stops", { skip: !ELECTRON }, async () => {
  await json(`${out} const t=await taskSpace('bar'); await t.page('p1').goto('${base}/bar'); out(1)`);
  const s = [...state.spaces.values()].find((s) => s.name === "bar");
  await evalIn(await control(), `self.agentHost(JSON.stringify({type:'reveal',spaceId:${s.id}}))`);
  await sleep(500);
  const b = await bar();
  const press = async (id, count = 1) => {
    await evalIn(b, `for (let i = 0; i < ${count}; i++) document.querySelector('#${id}').click()`);
    await sleep(500);
  };
  assert.equal(await evalIn(b, `document.querySelector('#who').textContent`), "Agent is in control");
  assert.match(await evalIn(await ui(), "document.body.className"), /agent/);
  const buttonPositions = () => evalIn(b, `['#toggle', '#stop'].map(id => document.querySelector(id).offsetLeft)`);
  const before = await buttonPositions();
  await press("toggle", 2); // A second click before the label changes must not give control back.
  assert.equal(s.ownership, "agentDelegatedToUser");
  assert.equal(await evalIn(b, `document.querySelector('#toggle').textContent`), "Return to agent");
  assert.deepEqual(await buttonPositions(), before, "neither button moves during handoff");
  assert.match(
    (await agent(`const t=await taskSpace('bar'); console.log(await t.page('p1').title())`)).text,
    /Control of this task space is with the user/,
  );
  assert.doesNotMatch((await agent(`const t=await claimTaskSpace('bar'); console.log('CLAIMED')`)).text, /CLAIMED/);
  await press("toggle");
  assert.equal(s.ownership, "agent");
  assert.equal(await json(`${out} const t=await taskSpace('bar'); out(await t.page('p1').title())`), "/bar");
  await press("stop");
  assert.equal(s.ownership, "user");
  assert.equal(await evalIn(b, `document.querySelector('#bar').hidden`), true);
});
test(
  "the Desk preview follows the selected tab even when the agent last used another",
  { skip: !ELECTRON },
  async () => {
    const id = await json(`${out}
    const d = await taskSpace("preview");
    await d.page("p1").goto("data:text/html,<title>red</title><body bgcolor=red>");
    await (await d.newPage()).goto("data:text/html,<title>blue</title><body bgcolor=blue>");
    out(d.spaceId);`);
    const u = await ui();
    const desk = state.spaces.get(id);
    await evalIn(u, `browser.send("openSpace", ${desk.groupId})`);
    await until(() => evalIn(u, `state.space.key === ${desk.groupId} && state.tabs.length === 2`));
    for (const [index, color, channel] of [[1, "blue", 2], [0, "red", 0]]) {
      await evalIn(u, `browser.send("selectTab",state.tabs[${index}].id)`);
      await until(() => evalIn(u, `state.active === state.tabs[${index}].id`));
      await evalIn(u, `browser.send("togglePanel")`);
      await until(() => state.thumbs.get(id)?.url.includes("<title>" + color + "</title>"));
      // Read the rendered JPEG as well as the mini tab strip. An old picture can have the right label.
      await until(() =>
        evalIn(
          u,
          `(() => {
      const card = document.querySelector("#panel:not([hidden]) .card.current");
      const image = card?.querySelector(".shot:not([hidden])");
      if (!image?.naturalWidth || card.querySelector(".mtab.on")?.title !== "${color}") return false;
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.drawImage(image, 0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b][${channel}] > 220 && r + g + b < 300;
    })()`,
        )
      );
      await evalIn(u, `browser.send("togglePanel")`);
      await until(() => evalIn(u, "!state.panel"));
    }
    await json(`${out} const d=await taskSpace(${id}); await d.finish({keep:[]}); out(1)`);
  },
);
test("the Desk overview lists every Desk, and opens, adds and closes them", { skip: !ELECTRON }, async () => {
  await json(`${out} const t=await taskSpace('panel one'); await t.page('p1').goto('${base}/one'); out(1)`);
  const u = await ui();
  const toggle = async () => {
    await evalIn(u, `document.querySelector('#spaceBtn').click()`);
    await sleep(900);
  };
  const card = (name) =>
    `[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent===${JSON.stringify(name)})`;
  await toggle();
  const list = await names(u);
  assert.match(list, /^Desk\|/);
  assert.match(list, /panel one/);
  assert.equal(await evalIn(u, `document.querySelector('#count').textContent`), `${list.split("|").length} Desks`);
  assert.equal(await evalIn(u, `${card("panel one")}.classList.contains('agent')`), true);
  await evalIn(u, `${card("panel one")}.click()`);
  await sleep(600);
  assert.equal(await evalIn(u, `document.querySelector('#panel').hidden`), true, "choosing a Desk closes the overview");
  assert.equal(await evalIn(u, `document.querySelector('#url').value`), base + "/one");
  assert.equal(await evalIn(u, `document.querySelector('#chip').textContent`), "panel one");
  await toggle();
  await evalIn(u, `document.querySelector('.card.add').click()`);
  await sleep(1200);
  const mine = [...state.spaces.values()].find((s) => /^Desk \d+$/.test(s.name));
  assert.equal(mine?.ownership, "user");
  assert.equal(await evalIn(u, `document.querySelector('#chip').textContent`), mine.name);
  await toggle();
  const desk = [...state.spaces.values()].find((s) => s.name === "panel one");
  await until(() => state.thumbs.has(desk.id));
  await evalIn(u, `${card("panel one")}.querySelector('.close').click()`);
  await sleep(1200);
  assert.equal([...state.spaces.values()].some((s) => s.name === "panel one"), false);
  assert.equal(state.thumbs.has(desk.id), false, "closing a Desk releases its cached preview");
  assert.doesNotMatch(await names(u), /panel one/);
  assert.equal(
    (await cdp.send("Target.getTargets")).targetInfos.some((t) => t.url === base + "/one"),
    false,
    "its pages are closed",
  );
});
test("an agent can photograph a page that is not on screen", { skip: !ELECTRON }, async () => {
  const r = await json(
    `${out} const t=await taskSpace('unseen'); const p=t.page('p1'); await p.goto('${base}/unseen'); const m=await p.cdp('Page.getLayoutMetrics'); const s=await p.cdp('Page.captureScreenshot',{format:'jpeg',quality:20}); out({w:m.cssVisualViewport.clientWidth,bytes:s.data.length})`,
  );
  assert.ok(r.w > 300, `viewport ${r.w}`);
  assert.ok(r.bytes > 500);
});
test("a screenshot keeps its colours whatever its size", { skip: !ELECTRON }, async () => {
  const sizes = [[300, 200], [301, 201]];
  const files = await json(
    `${out} const t=await taskSpace('colours'); const p=t.page('p1'); await p.goto('data:text/html,<body bgcolor=red>');
    const files=[]; for (const [width, height] of ${
      JSON.stringify(sizes)
    }) files.push(await p.screenshot({ clip: { x: 0, y: 0, width, height } })); out(files)`,
  );
  const pictures = files.map((file) => readFileSync(file));
  for (const file of files) rmSync(file);
  // Only a wide-gamut screen gives its pictures a profile.
  const [whole, cut] = pictures.map((png) => png.includes("iCCP"));
  assert.equal(cut, whole);
  for (const [i, [width, height]] of sizes.entries()) {
    assert.deepEqual(await lookAt(pictures[i].toString("base64"), 5, 5), [width, height, 255, 0, 0, 255]);
  }
});
test("a page keeps its size whatever becomes of its pictures", { skip: !ELECTRON }, async () => {
  const desk =
    `${out} const p=(await taskSpace('half')).page('p1'); const size=()=>p.evaluate(()=>[innerWidth,innerHeight]);`;
  const size = () => json(`${desk} out(await size())`);
  const undrawn = `await p.goto('${base}/undrawn', {waitUntil:'commit'});`;
  const leave = `p.screenshot().catch(()=>{}); await new Promise((ok)=>setTimeout(ok, 500)); process.exit();`;
  const whole = await json(`${desk} await p.goto('${base}/half'); out(await size())`);

  await agent(`${desk} ${undrawn} ${leave}`);
  assert.deepEqual(await size(), whole, "the script has left, and nothing is drawn");
  const two = [1, 2].map(() => json(`${desk} await p.screenshot(); out('taken')`));
  await sleep(500);
  arrive();
  assert.deepEqual(await Promise.all(two), ["taken", "taken"]);
  assert.deepEqual(await size(), whole, "two more scripts have their pictures");

  await agent(`${desk} ${undrawn} ${leave}`);
  const next = await json(
    `${desk} await p.goto('${base}/half'); await p.evaluate(${redCorner}); out((await p.cdp('Page.captureScreenshot',{format:'png'})).data)`,
  );
  assert.deepEqual(await size(), whole, "the page has gone on to another document");
  assert.deepEqual((await lookAt(next, -5, -5)).slice(2), [255, 0, 0, 255], "which fills its view");
});
test("a page keeps its size when the overview wanted to show it before it had drawn", { skip: !ELECTRON }, async () => {
  const desk = `${out} const p=(await taskSpace('early')).page('p1');`;
  const undrawn = `await p.goto('${base}/undrawn?early', {waitUntil:'commit'});`;
  const whole = await json(
    `${desk} await p.goto('${base}/early'); out(await p.evaluate(()=>[innerWidth,innerHeight]))`,
  );
  const page = [...state.spaces.values()].find((s) => s.name === "early").active;
  const seen = await attachTo((t) => t.targetId === page);
  const size = () => evalIn(seen, "[innerWidth, innerHeight]");

  await agent(`${desk} ${undrawn}`);
  await user("panel", "early");
  await user("toggle", "early");
  assert.deepEqual(await size(), whole, "the user has taken the page over");
  await sleep(4000); // the overview waits no longer
  arrive();
  await sleep(500);
  assert.deepEqual(await size(), whole, "and it has drawn");
  await user("toggle", "early");

  await agent(`${desk} ${undrawn}`);
  await user("panel", "early");
  await agent(`${desk} await p.goto('${base}/early'); await p.evaluate(${redCorner})`);
  assert.deepEqual(await size(), whole, "it has gone on to another document");
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }, seen);
  assert.deepEqual((await lookAt(data, -5, -5)).slice(2), [255, 0, 0, 255], "which fills its view");
});
test("each profile keeps its own logins, and Desks in one profile share them", { skip: !ELECTRON }, async () => {
  const u = await ui();
  await evalIn(u, `browser.send('addProfile','Work')`);
  await sleep(400);
  const seen =
    `async (t) => { const p=t.page('p1'); await p.goto('${base}/who'); return p.evaluate(()=>document.querySelector('h1').textContent); }`;
  const r = await json(`${out} const seen=${seen}; const ps=await profiles(); const work=ps.find(p=>p.name==='Work');
    const a=await taskSpace('work a',{profileId:work.id}); const before=await seen(a); await (await a.newPage()).goto('${base}/login');
    const b=await taskSpace('work b',{profileId:'work'}); const mine=await taskSpace('personal'); const bad=await attempt(()=>taskSpace('nowhere',{profileId:'nope'}));
    const secret=await taskSpace('secret',{profileId:'private'});
    out({names:ps.map(p=>p.name+(p.isDefault?'*':'')+(p.isPrivate?'~':'')), before, shared:await seen(b), personal:await seen(mine), secret:await seen(secret), bad})`);
  assert.deepEqual(r.names, ["Personal*", "Work", "Private~"]);
  assert.equal(r.secret, "logged out", "a private Desk shares no one's logins");
  assert.equal(r.before, "logged out", "a new profile starts signed out of everything");
  assert.equal(r.shared, "logged in", "a second Desk in the profile is already signed in");
  assert.equal(r.personal, "logged in", "the default profile still has the user's own login");
  assert.ok(r.bad.error, "an unknown profile is refused");
  await evalIn(u, `document.querySelector('#panel').hidden && document.querySelector('#spaceBtn').click()`);
  await sleep(900);
  // The card is the Desk's window in small (both its tabs show), its profile in grey beside the name.
  const card = await evalIn(
    u,
    `(()=>{const c=[...document.querySelectorAll('.card')].find(c=>c.querySelector('.name')?.textContent==='work a'); return c.querySelector('.sub').textContent+'|'+c.querySelectorAll('.mtab').length})()`,
  );
  assert.equal(card, "Work|2");
  const privateCard = await evalIn(u, "state.panel.cards.find(c => c.profile.private)");
  assert.equal(privateCard.state, "agent");
  assert.equal(privateCard.tabCount, 1);
  assert.doesNotMatch(JSON.stringify(privateCard), /secret|127\.0\.0\.1|logged out/);
  assert.equal(privateCard.shot, null);
  const secret = [...state.spaces.values()].find((s) => s.profileId === "Private");
  assert.equal(state.thumbs.has(secret.id), false, "no background capture of the private Desk");
  assert.equal(
    await evalIn(u, `[...document.querySelectorAll('#filters .seg span')].map(c=>c.textContent).join('|')`),
    "All|Working|Needs you|Done",
  );
  assert.equal(await evalIn(u, `document.querySelector('#pfilter .label').textContent`), "All profiles");
  await evalIn(u, `document.querySelector('#pfilter').click()`);
  await sleep(200);
  assert.deepEqual(await evalIn(u, `[...document.querySelectorAll('#pmenu .label')].map(e=>e.textContent)`), [
    "All profiles",
    "Personal",
    "Work",
  ]);
  await evalIn(u, `[...document.querySelectorAll('#pmenu button')].find(b=>b.textContent.includes('Work')).click()`);
  await sleep(300);
  assert.equal(
    await evalIn(u, `[...document.querySelectorAll('.card:not([hidden]) .name')].map(n=>n.textContent).join('|')`),
    "work a|work b",
    "the profile filter shows only that profile's Desks",
  );
  await evalIn(u, `document.querySelector('#panel').hidden || document.querySelector('#spaceBtn').click()`);
  await sleep(400);
});
