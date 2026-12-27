// Measures how long an agent's work takes and how evenly the interface moves, on pages served from here. Prints tables,
// and saves every sample in speed.json. For numbers worth comparing, leave the Mac alone while it runs.
// Run: ELECTRON_RUN_AS_NODE=1 browser/electron/Electron.app/Contents/MacOS/Electron test/speed.mjs <output folder> [agent | motion]
import http from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";
import { sleep } from "./harness.mjs";
import { sum } from "./speed/numbers.mjs";

const [out, only] = process.argv.slice(2);
if (!out) throw new Error("say which folder the numbers go to");
mkdirSync(out, { recursive: true });
// The Electron this runs on is the one to measure, not an installed app.
if (process.versions.electron) process.env.DAYBREAK_ELECTRON ??= process.execPath;

const FORM = `<h1>Sign up</h1><form onsubmit="return false">
  <label>Name <input id="name"></label><label>Mail <input id="mail"></label>
  <button id="go" onclick="document.title = 'Sent ' + document.querySelector('#name').value">Send</button></form>
  <p>We write once a month. <a href="/terms">Terms</a> <a href="/privacy">Privacy</a></p>`;
/** A long list as shops and trackers have them: about 12,000 nodes, most of them out of view. */
const LIST = `<table>${
  Array.from({ length: 1000 }, (_, i) =>
    `<tr><td><input type="checkbox" aria-label="Choose ${i}"><td><a href="/item/${i}">Item number ${i}</a>
     <td><span>In stock</span> <b>${(i * 7) % 90} left</b><td><button>Add</button>`).join("")
}</table>`;
const PAGES = { "/small": FORM, "/large": FORM + LIST };
const site = http.createServer(async ({ url }, answer) => {
  const [, kind, ms] = url.split("/");
  if (kind === "picture") {
    await sleep(Number(ms));
    return answer.writeHead(200, { "content-type": "image/svg+xml" }).end(`<svg xmlns="http://www.w3.org/2000/svg"/>`);
  }
  answer.writeHead(200, { "content-type": "text/html" });
  answer.end(
    `<!doctype html><title>${url.slice(1)}</title>${
      kind === "late" ? `<img src="/picture/${ms}">` : PAGES[url] ?? `<h1>${url}</h1>`
    }`,
  );
});
await new Promise((ok) => site.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${site.address().port}`;

/** The share of this Mac's processors that other programs keep busy, seen over two seconds in which this one rests. */
async function busy() {
  const read = () => cpus().map(({ times }) => [times.idle, sum(Object.values(times))]);
  const before = read();
  await sleep(2000);
  const [idle, all] = [0, 1].map((k) => sum(read().map((now, i) => now[k] - before[i][k])));
  return 1 - idle / all;
}
const numbers = { at: new Date().toISOString(), electron: process.versions.electron, busy: [await busy()] };
if (only !== "motion") numbers.agent = await (await import("./speed/agent.mjs")).measureAgent({ out, base });
if (only !== "agent") numbers.motion = await (await import("./speed/motion.mjs")).measureMotion({ out, base });
numbers.busy.push(await busy());
writeFileSync(join(out, "speed.json"), JSON.stringify(numbers, null, 1));
const percent = numbers.busy.map((share) => `${Math.round(share * 100)}%`);
console.log(`\nOther programs kept the Mac ${percent[0]} busy before, ${percent[1]} after. Numbers in ${out}`);
if (Math.max(...numbers.busy) > 0.3) console.log("That is much: measure again before comparing.");
process.exit(0);
