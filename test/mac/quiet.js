// Run on the Mac with another app in front: `./daybreak run < test/mac/quiet.js`. None of these may leave a menu or panel on screen.
const { createServer } = await import("node:http");
const { execFileSync } = await import("node:child_process");
const html =
  `<title>quiet</title><div id=z style="width:200px;height:80px;background:pink">z</div><select id=s><option>1<option>2</select><input type=file id=f>
<button id=save onclick="showSaveFilePicker().then(()=>ev.push('saved'),e=>ev.push(e.name))">save</button><a id=pop target=_blank href="/p">pop</a>
<script>window.ev=[];for(const k of ['mousedown','mouseup','contextmenu'])addEventListener(k,e=>ev.push(k+e.button))</script>`;
const site = createServer((_q, r) => {
  r.setHeader("content-type", "text/html");
  r.end(html);
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const JXA =
  `ObjC.import('CoreGraphics');ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(0,0))).filter(w=>w.kCGWindowOwnerName=='Daybreak'&&w.kCGWindowBounds.Height>40).map(w=>(w.kCGWindowIsOnscreen?'+':'-')+w.kCGWindowLayer+':'+w.kCGWindowBounds.Width+'x'+w.kCGWindowBounds.Height).join(' ')`;
const windows = () => execFileSync("osascript", ["-l", "JavaScript", "-e", JXA], { encoding: "utf8" }).trim();
const front = () =>
  execFileSync("sh", ["-c", "lsappinfo info -only name $(lsappinfo front)"], { encoding: "utf8" }).trim();
const t = await taskSpace("检查系统弹窗");
const p = t.page("p1");
try {
  await p.goto(`http://localhost:${site.address().port}/`);
  console.log("before", "|", windows(), "|", front());
  for (
    const [what, sel, opt] of [
      ["right click", "#z", { button: "right" }],
      ["right click again", "#z", { button: "right" }],
      ["select", "#s"],
      ["file input", "#f"],
      ["save panel", "#save"],
      ["popup", "#pop"],
      ["left click", "#z"],
    ]
  ) {
    const at = Date.now();
    let e = "";
    try {
      await p.click(sel, opt);
    } catch (x) {
      e = x.message;
    }
    const ms = Date.now() - at;
    await p.waitForTimeout(600);
    console.log(what, ms + "ms", "|", windows(), "|", front(), "|", await p.evaluate(() => ev.splice(0).join()), e);
  }
} finally {
  site.close();
  await t.finish({ keep: [] });
}
