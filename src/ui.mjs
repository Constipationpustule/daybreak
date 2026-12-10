// The manager page: shows the browser and its hot reloads, and starts, stops and reloads it.
// Listens on this machine only. Every request must carry the token from the page's address, so a website cannot use it.
import http from "node:http";
import { connect } from "node:net";
import { execFile, spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline";
import { closeSync, fstatSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, paths, showBrowser } from "./paths.mjs";

const token = randomBytes(18).toString("base64url");
const file = join(paths.root, "ui.json");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dial = () =>
  new Promise((ok) => {
    const s = connect(paths.socket);
    s.once("connect", () => ok(s));
    s.once("error", () => ok(null));
  });
async function daemon(req) {
  const s = await dial();
  if (!s) return null;
  return new Promise((ok) => {
    s.write(JSON.stringify(req) + "\n");
    createInterface({ input: s }).on("line", (l) => ok(JSON.parse(l))).on("close", () => ok({}));
  });
}
const cli = (...args) =>
  new Promise((ok) =>
    spawn(process.execPath, [join(app, "src", "cli.mjs"), ...args], { stdio: "ignore" }).on("close", ok)
  );

function tail(path, lines) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const n = Math.min(size, 96 * 1024);
    const b = Buffer.alloc(n);
    readSync(fd, b, 0, n, size - n);
    return b.toString("utf8").split("\n").filter(Boolean).slice(-lines);
  } catch {
    return [];
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
/** Memory of a process and everything it started, in bytes. */
const tree = (pid) =>
  new Promise((ok) =>
    execFile("ps", ["-axo", "pid=,ppid=,rss="], (e, out) => {
      if (e || !pid) return ok(0);
      const rows = out.trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
      const kids = new Map();
      for (const [p, pp] of rows) kids.set(pp, [...(kids.get(pp) || []), p]);
      const rss = new Map(rows.map(([p, , r]) => [p, r]));
      let sum = 0;
      for (const todo = [pid]; todo.length;) {
        const p = todo.pop();
        sum += rss.get(p) || 0;
        todo.push(...(kids.get(p) || []));
      }
      ok(sum * 1024);
    })
  );

let lastDev = true;
async function snapshot() {
  const status = (await daemon({ status: true }))?.status || null;
  if (status) lastDev = status.dev;
  return {
    running: !!status,
    status,
    browserRss: status ? await tree(status.browserPid) : 0,
    log: tail(paths.log, 300),
    dir: app,
    data: paths.root,
    mac: process.platform === "darwin",
  };
}
const gone = async () => {
  for (let i = 0; i < 100 && (await dial().then((s) => (s?.destroy(), s))); i++) await sleep(100);
};
const acts = {
  async start({ dev = lastDev }) {
    await cli("start", "--background", ...(dev ? ["--dev"] : []));
  },
  async stop() {
    await cli("stop");
    await gone();
  },
  async restart() {
    const dev = lastDev;
    await cli("stop");
    await gone();
    await cli("start", "--background", ...(dev ? ["--dev"] : []));
  },
  async reload({ kinds }) {
    return daemon({ reload: (kinds || []).filter((k) => k === "src" || k === "ext") });
  },
  async watch({ on }) {
    await daemon({ watch: !!on });
  },
  async show() {
    await showBrowser();
  },
};

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const server = http.createServer(async (q, r) => {
  const send = (code, body, type = "application/json") => {
    r.writeHead(code, {
      "content-type": type + "; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    r.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  try {
    const port = server.address().port;
    const url = new URL(q.url, "http://x");
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(q.headers.host)) return send(403, { error: "forbidden" });
    if (q.method === "GET" && url.pathname === "/") {
      return same(url.searchParams.get("t") || "", token)
        ? send(200, readFileSync(join(app, "src", "ui.html"), "utf8"), "text/html")
        : send(403, "这个地址缺少口令。运行 daybreak ui 取得完整地址。", "text/plain");
    }
    if (!same(q.headers["x-token"] || "", token)) return send(403, { error: "forbidden" });
    if (q.method === "GET" && url.pathname === "/api/ping") return send(200, { ok: true });
    if (q.method === "GET" && url.pathname === "/api/state") return send(200, await snapshot());
    if (q.method === "POST" && url.pathname === "/api/act") {
      let body = "";
      for await (const c of q) {
        body += c;
        if (body.length > 4096) return send(413, { error: "too large" });
      }
      const m = JSON.parse(body || "{}");
      if (!Object.hasOwn(acts, m.action)) return send(400, { error: "unknown action" });
      return send(200, { result: (await acts[m.action](m)) ?? null, ...(await snapshot()) });
    }
    send(404, { error: "not found" });
  } catch (e) {
    send(500, { error: e.message });
  }
});
const want = Number(process.env.DAYBREAK_UI_PORT) || 17518;
server.on("error", (e) => {
  if (e.code === "EADDRINUSE" && !server.listening) server.listen(0, "127.0.0.1");
  else throw e;
});
server.on("listening", () => {
  writeFileSync(file, JSON.stringify({ port: server.address().port, token, pid: process.pid }), { mode: 0o600 });
  console.log(new Date().toTimeString().slice(0, 8), "manager page on port", server.address().port);
});
server.listen(want, "127.0.0.1");
for (const s of ["SIGINT", "SIGTERM"]) {
  process.on(s, () => {
    rmSync(file, { force: true });
    process.exit(0);
  });
}
