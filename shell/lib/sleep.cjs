// Tabs asleep. A page left alone in the background still holds its memory, often a hundred megabytes, so one of the
// user's own that has not been looked at for a while gives it back. The tab stays where it is, with its title, icon and
// history, and its page loads again, at the same place, when it is next needed.
// While energy is saved such a page is paused long before that: it keeps its memory and everything in it, runs nothing,
// and goes on where it stopped.
const { tabs, spaces, withDebugger } = require("./shared.cjs");
const { prefs } = require("./prefs.cjs");
const { saving } = require("./saver.cjs");
const { isOwn, perms, profileOf, downloads } = require("./profiles.cjs");

const SLEEP_AFTER = Number(process.env.DAYBREAK_SLEEP_AFTER) || 60 * 60 * 1000;
const PAUSE_AFTER = SLEEP_AFTER / 12;
/** Loading again would lose what was typed, and an editor cannot say whether its text is saved, so such pages stay. */
const TYPED_IN = `(() => {
  const typed = (e) => e.type !== "hidden" && (e.value !== e.defaultValue || e.checked !== e.defaultChecked);
  return document.designMode === "on" || !!document.querySelector("[contenteditable]:not([contenteditable=false])") ||
    [...document.querySelectorAll("input, textarea")].some(typed);
})()`;

/** A page that may ring, or notify the user, has to stay awake to do it. */
function onCall(t) {
  const site = profileOf(spaces.get(t.space).profile).id + " " + new URL(t.url).origin + " ";
  return ["notifications", "camera", "microphone"].some((kind) => perms.get(site + kind) === "allow");
}
const processes = ({ pending, wc }) =>
  pending || wc.isDestroyed() || wc.isCrashed() ? [] : wc.mainFrame.framesInSubtree.map((frame) => frame.osProcessId);
/** Ending a page's process ends every page in it. */
function shares(t) {
  const mine = t.wc.mainFrame.osProcessId;
  return [...tabs.values()].some((other) => other !== t && processes(other).includes(mine));
}
/** Whether the user left this tab at least so long ago, in ms, and nothing goes on in it that they would miss. */
function idle(t, since) {
  const s = spaces.get(t.space), wc = t.wc;
  return !!s && isOwn(s) && !t.settings && !t.asleep && !t.pending && !t.loading && !t.visible && !t.keep &&
    Date.now() - t.leftAt >= since && !wc.isDestroyed() && !wc.isCrashed() && /^https?:/.test(t.url) &&
    !wc.isCurrentlyAudible() &&
    !wc.isBeingCaptured() && !wc.isDevToolsOpened() && !onCall(t);
}
/** What a form led to can only be loaded again by sending the form again. */
const fromForm = (wc) =>
  withDebugger(wc, async (send) => {
    const { entries, currentIndex } = await send("Page.getNavigationHistory");
    return entries[currentIndex].transitionType === "form_submit";
  });
/** A paused page answers nothing, so whoever wants something of it lets it go on first. */
const run = (t, on) =>
  withDebugger(t.wc, (send) => send("Page.setWebLifecycleState", { state: on ? "active" : "frozen" }));
async function pause(t) {
  t.paused = true;
  await run(t, false);
  // The user may have come back to it in between.
  if (!t.paused || t.visible) await resume(t);
}
async function resume(t) {
  t.paused = false;
  if (!t.wc.isDestroyed()) await run(t, true);
}
async function sleep(t) {
  if (t.paused) await resume(t);
  if (await fromForm(t.wc)) return void (t.stays = t.leftAt);
  const frames = t.wc.mainFrame.framesInSubtree;
  const typed = await Promise.all(frames.map((frame) => frame.executeJavaScript(TYPED_IN)));
  const at = await t.wc.executeJavaScript("[scrollX, scrollY]");
  if (typed.includes(true)) return void (t.stays = t.leftAt);
  // The user may have come back to the tab while its page was answering.
  if (!idle(t, SLEEP_AFTER) || shares(t)) return;
  t.asleep = at;
  t.wc.forcefullyCrashRenderer();
}
/** Loads the page of a tab that has none: one asleep, or one brought back at startup and not looked at yet. One that is
 *  paused goes on. */
function wake(t) {
  if (t.paused) resume(t).catch(() => {});
  if (t.pending) {
    const open = t.pending;
    t.pending = null;
    open();
  } else if (t.asleep) {
    const [x, y] = t.asleep;
    t.asleep = null;
    t.wc.once("did-stop-loading", () => t.wc.executeJavaScript(`scrollTo(${x}, ${y})`).catch(() => {}));
    t.wc.reload();
  }
}
async function sleepIdle() {
  if (downloads.some((d) => d.state === "going")) return;
  const left = (since) => [...tabs.values()].filter((t) => idle(t, since));
  if (prefs.sleepTabs) {
    // One that had to stay is not asked again, nor let out of its pause for that, until the user has been back.
    for (const t of left(SLEEP_AFTER).filter((t) => t.stays !== t.leftAt && !shares(t))) await sleep(t).catch(() => {});
  }
  if (saving()) { for (const t of left(PAUSE_AFTER)) if (!t.paused) await pause(t).catch(() => {}); }
}
/** Energy is no longer saved: every page may go on. */
const resumeAll = () => [...tabs.values()].filter((t) => t.paused).forEach(wake);
const watchIdle = () => setInterval(sleepIdle, Math.min(PAUSE_AFTER, 60 * 1000)).unref();

module.exports = { wake, resumeAll, watchIdle };
