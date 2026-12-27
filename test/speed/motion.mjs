// How evenly the interface moves. The browser itself notes when each frame reached the screen and when each animation
// began and ended, so nothing here depends on code running in the page while it moves.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, sleep, until } from "../harness.mjs";
import { median, sum, table } from "./numbers.mjs";

const CATEGORIES = [
  "disabled-by-default-devtools.timeline.frame",
  "devtools.timeline",
  "blink.animations",
  "blink.user_timing",
];
/** The time a frame may take at 60 Hz, and how far apart two evenly shown frames can be noted. */
const FRAME = 1000 / 60, JITTER = 2;
const LAYOUT = new Set(["UpdateLayoutTree", "Layout", "PrePaint", "Paint"]);

export async function measureMotion({ out, base }) {
  const { cdp, agent, session, ev, ui, close } = await launch({
    out,
    before: ["-r", join(import.meta.dirname, "unseen.cjs")],
    env: {
      DAYBREAK_HIDDEN: "",
      DAYBREAK_LANG: "en",
      DAYBREAK_PROFILE: mkdtempSync(join(tmpdir(), "daybreak-motion-")),
    },
  });
  const run = (code) => ev(ui, code);
  const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);

  const bridge = await session("bridge.html");
  await ev(bridge, "self.spaces.front()");
  const refresh = median(
    await run(`new Promise((done) => {
      const gaps = [];
      let last;
      const next = (at) => {
        if (last) gaps.push(at - last);
        last = at;
        gaps.length < 60 ? requestAnimationFrame(next) : done(gaps);
      };
      requestAnimationFrame(next);
      setTimeout(() => done([0]), 5000);
    })`),
  );
  if (!refresh) throw new Error("the screen is off or locked, so there are no frames to time");

  // A morning's worth of work: a dozen tabs, and Desks agents work in.
  for (let i = 0; i < 12; i++) {
    await run(`send("newTab")`);
    await until(() => run(`state.tabs.length === ${i + 2}`));
    await run(`send("navigate", "${base}/page-${i}")`);
  }
  for (const name of ["compare prices", "read the docs", "weekly report", "book a table", "find a flat"]) {
    await agent(`const { page } = await openTask("${name}"); await page.goto("${base}/small");`);
  }
  const vertical = async (on) => {
    await run(`send("settings")`);
    const settings = await until(() => session("/ui/settings.html"));
    await until(() => ev(settings, `typeof settings === "object"`));
    await ev(settings, `settings.set("verticalTabs", ${on})`);
    await until(() => run(`!!state.strip.left === ${on}`));
    await run(`send("closeTab")`);
    await sleep(500);
  };
  let traced, finished;
  const own = cdp.onEvent;
  cdp.onEvent = (m) => {
    if (m.method === "Tracing.dataCollected") traced.push(...m.params.value);
    else if (m.method === "Tracing.tracingComplete") finished();
    else own(m);
  };
  /** Does things in turn, `times` round, and returns how the page `sid` moved at each: { name: [sample, …] }. */
  async function trace(sid, steps, times) {
    traced = [];
    await cdp.send("Tracing.start", {
      transferMode: "ReportEvents",
      traceConfig: { includedCategories: CATEGORIES, excludedCategories: ["*"], recordMode: "recordAsMuchAsPossible" },
    });
    for (let i = 0; i < times; i++) {
      for (const [name, [ms, act]] of Object.entries(steps)) {
        await ev(sid, `performance.mark(${JSON.stringify("speed:" + name)})`);
        await act();
        await sleep(ms);
      }
    }
    const done = new Promise((ok) => finished = ok);
    await cdp.send("Tracing.end");
    await done;
    const events = traced.filter((e) => e.ts).sort((a, b) => a.ts - b.ts);
    const marks = events.filter((e) => e.name.startsWith("speed:"));
    const samples = {};
    marks.forEach((mark, i) => {
      const end = marks[i + 1]?.ts ?? Infinity;
      const mine = events.filter((e) => e.pid === mark.pid && e.ts >= mark.ts && e.ts < end);
      (samples[mark.name.slice(6)] ??= []).push(read(mine, mark.ts));
    });
    return samples;
  }
  /** One movement: how soon the first frame came, and how the frames were spaced from its start to its end. */
  function read(events, asked) {
    const at = (e) => (e.ts - asked) / 1000;
    const shown = events.filter((e) => e.name === "SubmitCompositorFrameToPresentationCompositorFrame" && e.ph === "e")
      .map(at).filter((t, i, all) => !i || t - all[i - 1] > 1);
    // Those that ran to their end: a spinner has none, and one that was cut short is part of another movement.
    const open = new Map(), spans = [];
    for (const e of events.filter((e) => e.name === "Animation")) {
      const id = e.id2.local;
      if (e.ph === "b") open.set(id, e);
      else if (e.ph === "e" && open.has(id)) {
        const began = open.get(id);
        open.delete(id);
        if (began.args.endData?.state === "finished") spans.push([at(began), at(e)]);
      }
    }
    const from = Math.min(...spans.map((s) => s[0])), to = Math.max(...spans.map((s) => s[1]));
    const frames = shown.filter((t) => t >= from && t <= to);
    const work = events.filter((e) => e.ph === "X" && e.dur);
    return {
      first: shown[0],
      moving: spans.length ? to - from : 0,
      gaps: frames.slice(1).map((t, i) => t - frames[i]),
      longestTask: Math.max(0, ...work.map((e) => e.dur / 1000)),
      layout: sum(work.filter((e) => LAYOUT.has(e.name)).map((e) => e.dur / 1000)),
    };
  }

  const tabs = {
    "open a tab": [600, () => click("#newTab")],
    "close a tab": [450, () => click(".tab.on .x")],
    "switch tabs": [450, () => run(`send("stepTab", -1)`)],
  };
  const folding = {
    "fold the sidebar": [450, () => click("#railToggle")],
    "unfold the sidebar": [450, () => click("#railToggle")],
  };
  // The names in brackets only put things back.
  const lists = {
    "address suggestions": [500, () =>
      run(`(() => {
        const field = document.querySelector("#url");
        field.focus();
        field.value = "page";
        field.dispatchEvent(new Event("input"));
      })()`)],
    "(suggestions leave)": [300, () => run(`document.querySelector("#url").blur()`)],
    "tab search": [450, () => run("tabSearch.toggle()")],
    "(tab search leaves)": [300, () => run("tabSearch.close()")],
    "open the overview": [1000, () => click("#spaceBtn")],
    "leave the overview": [600, () => click("#boardBtn")],
    "(the overview again)": [1000, () => click("#spaceBtn")],
    "open a Desk from its card": [700, () => click(".card.current")],
  };
  const moves = { full: {}, reduced: {} };
  /** Every movement with the user's motion setting as it is, then a few with Reduce motion on. */
  async function both(sid, steps, where = "") {
    for (const [kind, times] of [["full", 8], ["reduced", 3]]) {
      await cdp.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value: kind === "reduced" ? "reduce" : "no-preference" }],
      }, sid);
      for (const [name, samples] of Object.entries(await trace(sid, steps, times))) {
        if (name[0] !== "(") moves[kind][name + where] = samples;
      }
    }
  }
  await both(ui, tabs, ", tabs on top");
  await both(ui, lists);
  await vertical(true);
  await both(ui, tabs, ", tabs at the side");
  await both(ui, folding);

  // The agent's pointer lies in a window of its own, over the Desk it works in.
  await click("#spaceBtn");
  const { key } = await until(() => run(`state.panel?.cards.find((card) => card.name === "find a flat")`));
  await run(`send("openSpace", ${key})`);
  const pointer = await until(() => session("/ui/cursor.html"));
  let there = false;
  const glide = () => {
    there = !there;
    const at = there ? { x: 820, y: 520 } : { x: 160, y: 120 };
    return ev(bridge, `self.spaces.cursor(${key}, ${JSON.stringify(at)})`);
  };
  await glide();
  await until(() => ev(pointer, `document.visibilityState === "visible" && !document.querySelector("#me").hidden`));
  await sleep(1500);
  await both(pointer, { "the agent's pointer glides": [650, glide] });
  await close();

  /** Frames the screen could have shown in between, had each come in time. */
  const missed = (gap) => Math.max(0, Math.round(gap / refresh) - 1);
  for (const [kind, title] of [["full", "How the interface moves"], ["reduced", "The same with Reduce motion on"]]) {
    table(
      `${title} (ms; the screen shows a frame every ${refresh.toFixed(1)})`,
      Object.entries(moves[kind]).map(([name, samples]) => {
        const gaps = samples.flatMap((s) => s.gaps);
        const late = sum(gaps.map(missed));
        return {
          "": name,
          n: samples.length,
          "first frame": median(samples.map((s) => s.first)),
          "moves for": median(samples.map((s) => s.moving)),
          "frames missed": gaps.length ? `${Math.round(100 * late / (late + gaps.length))}%` : undefined,
          "over 16.7": gaps.length ? `${gaps.filter((g) => g > FRAME + JITTER).length} of ${gaps.length}` : undefined,
          "longest gap": gaps.length ? median(samples.map((s) => Math.max(0, ...s.gaps))) : undefined,
          "worst gap": gaps.length ? Math.max(...gaps) : undefined,
          "longest task": median(samples.map((s) => s.longestTask)),
          "layout and paint": median(samples.map((s) => s.layout)),
        };
      }),
    );
  }
  return { refresh, moves };
}
