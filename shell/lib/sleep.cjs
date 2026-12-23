// Tabs asleep. A page left alone in the background still holds its memory, often a hundred megabytes, so one of the
// user's own that has not been looked at for a while gives it back. The tab stays where it is, with its title, icon and
// history, and its page loads again, at the same place, when it is next needed.
const { tabs, spaces, withDebugger } = require("./shared.cjs");
const { prefs } = require("./prefs.cjs");
const { perms, profileOf, downloads } = require("./profiles.cjs");

const SLEEP_AFTER = Number(process.env.DAYBREAK_SLEEP_AFTER) || 60 * 60 * 1000;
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
const processes = (wc) =>
  wc.isDestroyed() || wc.isCrashed() ? [] : wc.mainFrame.framesInSubtree.map((frame) => frame.osProcessId);
/** Ending a page's process ends every page in it. */
function shares(t) {
  const mine = t.wc.mainFrame.osProcessId;
  return [...tabs.values()].some((other) => other !== t && processes(other.wc).includes(mine));
}
function idle(t) {
  const s = spaces.get(t.space), wc = t.wc;
  return !!s && !s.look && !s.muted && !t.settings && !t.asleep && !t.pending && !t.loading && !t.visible && !t.keep &&
    Date.now() - t.leftAt >= SLEEP_AFTER && !wc.isDestroyed() && !wc.isCrashed() && /^https?:/.test(t.url) &&
    !wc.isCurrentlyAudible() &&
    !wc.isBeingCaptured() && !wc.isDevToolsOpened() && !onCall(t) && !shares(t);
}
/** What a form led to can only be loaded again by sending the form again. */
const fromForm = (wc) =>
  withDebugger(wc, async (send) => {
    const { entries, currentIndex } = await send("Page.getNavigationHistory");
    return entries[currentIndex].transitionType === "form_submit";
  });
async function sleep(t) {
  if (await fromForm(t.wc)) return;
  const frames = t.wc.mainFrame.framesInSubtree;
  const typed = await Promise.all(frames.map((frame) => frame.executeJavaScript(TYPED_IN)));
  const at = await t.wc.executeJavaScript("[scrollX, scrollY]");
  // The user may have come back to the tab while its page was answering.
  if (typed.includes(true) || !idle(t)) return;
  t.asleep = at;
  t.wc.forcefullyCrashRenderer();
}
/** Loads the page of a tab that has none: one asleep, or one brought back at startup and not looked at yet. */
function wake(t) {
  if (t.pending) {
    const url = t.pending;
    t.pending = null;
    t.wc.loadURL(url).catch(() => {});
  } else if (t.asleep) {
    const [x, y] = t.asleep;
    t.asleep = null;
    t.wc.once("did-stop-loading", () => t.wc.executeJavaScript(`scrollTo(${x}, ${y})`).catch(() => {}));
    t.wc.reload();
  }
}
async function sleepIdle() {
  if (!prefs.sleepTabs || downloads.some((d) => d.state === "going")) return;
  for (const t of [...tabs.values()].filter(idle)) await sleep(t).catch(() => {});
}
const watchIdle = () => setInterval(sleepIdle, Math.min(SLEEP_AFTER, 60 * 1000)).unref();

module.exports = { wake, watchIdle };
