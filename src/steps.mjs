// A list of page actions done in one go, for agents that send plain data instead of a script.
import { openTask } from "./script.mjs";

/** What each step does with the Page, its `target` (a snapshot ref or a selector) and its `value`. */
const ACTIONS = {
  open: (page, _, url) => page.goto(url),
  click: (page, target) => page.click(target),
  fill: (page, target, text) => page.fill(target, text ?? ""),
  press: (page, target, keys) => (target ? page.press(target, keys) : page.keyboard.press(keys)),
  select: (page, target, option) => page.selectOption(target, option),
  hover: (page, target) => page.hover(target),
  wait: (page, target) => page.waitForSelector(target),
  scroll: async (page, _, pixels) => {
    const { x, y } = await page.evaluate(() => ({ x: innerWidth / 2, y: innerHeight / 2 }));
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, Number(pixels ?? 600));
  },
  text: (page, target) =>
    page.evaluate((css) => [...document.querySelectorAll(css)].map((e) => e.innerText.trim()), target || "body"),
  screenshot: (page) => page.screenshot(),
};
export const ACTION_NAMES = Object.keys(ACTIONS);

/**
 * Does the steps in order in one Desk and stops at the first that fails. Whatever happens, the page as it is then is
 * printed last, so the next list can be made without asking for it.
 */
export async function runSteps({ goal, spaceId, page: label, steps = [], snapshot = true }) {
  const opened = await openTask(goal, spaceId);
  const { task } = opened;
  let page = label ? task.page(label) : opened.page;
  console.log(`spaceId ${task.spaceId}`);
  let failure;
  for (const [i, { action, target, value }] of steps.entries()) {
    const name = `${i + 1}. ${[action, target].filter(Boolean).join(" ")}`;
    try {
      if (!Object.hasOwn(ACTIONS, action)) throw new Error(`unknown action; use one of ${ACTION_NAMES.join(", ")}`);
      const result = await ACTIONS[action](page, target, value);
      const popup = result?.popups?.[0];
      if (popup) page = task.page(popup.label);
      const shown = action === "text" ? JSON.stringify(result) : action === "screenshot" ? result : "ok";
      console.log(`${name}: ${shown}${popup ? `, continued in the new page ${popup.label}` : ""}`);
    } catch (e) {
      failure = new Error(`${name} failed, and the steps after it were not done: ${e.message}`);
      break;
    }
  }
  if (snapshot) {
    try {
      await page.waitForLoadState();
      console.log(await page.snapshot());
    } catch (e) {
      failure ??= e;
    }
  }
  if (failure) throw failure;
}

/** Prints the text of several addresses, or of what a CSS selector matches in them, loaded at the same time. */
export async function readAll({ goal, spaceId, urls, target }) {
  const { task } = await openTask(goal, spaceId);
  console.log(`spaceId ${task.spaceId}`);
  for (const result of await globalThis.readPages(task, urls, (page) => ACTIONS.text(page, target))) {
    console.log(JSON.stringify(result));
  }
}
