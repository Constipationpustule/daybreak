// How long an agent waits: for a script to start and end, and for each thing it does in a page.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, launch, sleep } from "../harness.mjs";
import { covered, median, now, quantile, table } from "./numbers.mjs";

const CLI = join(app, "src", "cli.mjs");
/** Runs the command line on this same Electron, as the app does, and returns what it printed. */
async function command(args, { env, input = "" } = {}) {
  const child = spawn(process.execPath, [CLI, ...args], {
    env: { ...process.env, ...env, ELECTRON_RUN_AS_NODE: "1" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  child.stdin.end(input);
  let text = "";
  child.stdout.setEncoding("utf8").on("data", (d) => text += d);
  const [code] = await once(child, "close");
  if (code) throw new Error(`${args.join(" ")} failed: ${text}`);
  return text;
}

/** Goes around a script: when it began and ended, when each of its timers ran, and what `time` measured in it. */
const timed = (body) => `
  const now = () => performance.timeOrigin + performance.now();
  const began = now(), timers = [], samples = {};
  const setTimer = setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    const from = now();
    return setTimer((...a) => {
      timers.push([from, now()]);
      fn(...a);
    }, ms, ...args);
  };
  const time = async (name, times, action) => {
    for (let i = 0; i < times; i++) {
      const from = now();
      const size = (await action(i))?.length;
      (samples[name] ??= []).push({ from, to: now(), size });
    }
  };
  ${body}
  return { began, ended: now(), timers, samples };`;

const ACTIONS = (base) => `
  const { task, page } = await openTask("measure actions");
  // Spread over 133 ms, so that a wait which looks at regular intervals is not caught at one lucky or unlucky moment.
  const late = (i) => 100 + 7 * i;
  await time("goto, small page", 20, () => page.goto("${base}/small"));
  await time("goto, loaded after 100 to 233 ms", 20, (i) => page.goto("${base}/late/" + late(i)));
  await time("wait for what appears after 100 to 233 ms", 20, async (i) => {
    await page.evaluate(([id, ms]) => {
      setTimeout(() => document.body.append(Object.assign(document.createElement("p"), { id, textContent: id })), ms);
    }, ["late-" + i, late(i)]);
    await page.waitForSelector("#late-" + i);
  });
  await page.goto("${base}/small");
  await time("snapshot, small page", 30, () => page.snapshot());
  await time("fill", 30, (i) => page.fill("#name", "Ada " + i));
  await time("click", 30, () => page.click("#go"));
  await time("screenshot", 15, async () => void (await page.screenshot()));
  await time("goto, large page", 5, () => page.goto("${base}/large"));
  await time("snapshot, large page, what is in view", 10, () => page.snapshot());
  await time("snapshot, large page, all of it", 5, () => page.snapshot({ scope: "full_page" }));
  await time("click, large page", 10, () => page.click("#go"));
  await task.finish({ keep: [] });
  await time("open and finish a Desk", 5, async (i) => (await openTask("measure Desk " + i)).task.finish({ keep: [] }));`;

/** Ten things done in a row, as an agent fills in a form and looks at what came of it. */
const TEN = (base) => [
  `await page.goto("${base}/small")`,
  `await page.snapshot()`,
  `await page.fill("#name", "Ada")`,
  `await page.fill("#mail", "ada@example.com")`,
  `await page.click("#go")`,
  `await page.snapshot()`,
  `await page.evaluate(() => document.title)`,
  `await page.click("#go")`,
  `await page.screenshot()`,
  `await page.snapshot()`,
];

/** Starting the browser for the first script, and the first script once it has started: with the real background process. */
async function coldStarts(times) {
  const home = mkdtempSync(join(tmpdir(), "daybreak-cold-"));
  const env = { DAYBREAK_HOME: home, DAYBREAK_HIDDEN: "1", DAYBREAK_ELECTRON: process.execPath };
  const took = async (args) => {
    const from = now();
    await command(args, { env });
    return now() - from;
  };
  const samples = { closed: [], fresh: [] };
  try {
    for (let i = 0; i < times; i++) {
      samples.closed.push(await took(["run", "-e", "0"]));
      await command(["stop"], { env });
      await command(["start", "--background"], { env });
      samples.fresh.push(await took(["run", "-e", "0"]));
      await command(["stop"], { env });
    }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
  return samples;
}

export async function measureAgent({ out, base }) {
  const cold = await coldStarts(4);
  const { cdp, core, close } = await launch({ out });
  const { paths } = await import("../../src/paths.mjs");

  /** Each command the browser was given, from asking to its answer. Acknowledged pictures answer nobody. */
  const commands = [];
  const raw = cdp.raw.bind(cdp);
  cdp.raw = (method, params, sessionId, done) => {
    const from = now();
    return raw(method, params, sessionId, (m) => {
      if (method !== "Page.screencastFrameAck") commands.push([from, now()]);
      done(m);
    });
  };
  // The background process's side of the socket, with a note of when each caller came and was let go.
  let caller;
  const server = createServer((c) => {
    const here = caller = { came: now() };
    const end = c.end.bind(c);
    c.end = (data) => {
      here.left = now();
      return end(data);
    };
    core.connect(c);
  });
  await new Promise((ok) => server.listen(paths.socket, ok));

  /** One script through the command line, once the next runner has had time to get ready, and where its time went. */
  async function invoke(body, { rest = 700 } = {}) {
    await sleep(rest);
    const from = now();
    const { began, ended, timers, samples } = JSON.parse(await command(["run"], { input: timed(body) }));
    const to = now(), { came, left } = caller;
    return {
      total: to - from,
      phases: { "process start": came - from, "host": began - came, "script": ended - began, "end": to - ended },
      runnerEnd: left - ended,
      timers,
      samples,
    };
  }

  const empty = [];
  for (let i = 0; i < 20; i++) empty.push(await invoke(""));

  const actions = await invoke(ACTIONS(base));
  const parts = ({ from, to }) => {
    const browser = covered(commands, from, to);
    const waiting = covered([...commands, ...actions.timers], from, to) - browser;
    return { total: to - from, browser, waiting, rest: to - from - browser - waiting };
  };
  const byAction = Object.entries(actions.samples).map(([name, list]) => ({
    name,
    size: list[0].size && median(list.map((s) => s.size)),
    samples: list.map(parts),
  }));

  const ten = TEN(base), together = [], apart = [];
  await invoke(`await openTask("ten actions")`);
  const desk =
    `const { page } = await openTask("", (await listTaskSpaces()).find((s) => s.name === "ten actions").id);`;
  for (let i = 0; i < 5; i++) {
    together.push((await invoke(desk + ten.join(";\n"))).total);
    let total = 0;
    for (const action of ten) total += (await invoke(desk + action, { rest: 350 })).total;
    apart.push(total);
  }
  server.close();
  await close();

  const row = (name, values) => ({ "": name, n: values.length, median: median(values), p95: quantile(values, 0.95) });
  table("A script, from the command to its end (ms)", [
    row("empty, browser closed", cold.closed),
    row("empty, first after the start", cold.fresh),
    row("empty, later", empty.map((r) => r.total)),
    row("ten actions in one script", together),
    row("ten actions in ten scripts", apart),
  ]);
  table(
    "Where an empty script's time goes (ms)",
    Object.keys(empty[0].phases).map((phase) => row(phase, empty.map((r) => r.phases[phase]))),
  );
  table(
    "Actions in a page (ms; what the median is made of)",
    byAction.map(({ name, size, samples }) => ({
      ...row(name, samples.map((s) => s.total)),
      browser: median(samples.map((s) => s.browser)),
      waiting: median(samples.map((s) => s.waiting)),
      runner: median(samples.map((s) => s.rest)),
      characters: size,
    })),
  );
  return {
    cold,
    empty: empty.map(({ total, phases, runnerEnd }) => ({ total, phases, runnerEnd })),
    byAction,
    together,
    apart,
  };
}
