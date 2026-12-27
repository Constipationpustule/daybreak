// What is said on the Mac while the user is in another app: a notification when a Desk begins to need them or is done,
// which opens that Desk, and on the Dock icon the number of Desks that wait.
const { app, Notification } = require("electron");
const fs = require("node:fs");
const { HIDDEN, spaces } = require("./shared.cjs");
const { counts } = require("./desk-info.cjs");
const { prefs, T } = require("./prefs.cjs");
const { isPrivate } = require("./profiles.cjs");

/** A hidden (test) browser says nothing on the Mac it runs on, only in the file the test reads. */
const post = (options) => {
  if (!HIDDEN) return new Notification(options);
  if (process.env.DAYBREAK_HINTS_FILE) {
    fs.appendFileSync(process.env.DAYBREAK_HINTS_FILE, JSON.stringify(options) + "\n");
  }
  return null;
};

/** What a Desk has to say to the user: that it waits (and for what, each question anew), that it is done, or nothing. */
function matter({ look }) {
  if (look?.state === "wait") return "wait " + (look.question?.id ?? "");
  return look?.state === "done" && look.by === "agent" ? "done" : "";
}
/** A private Desk says no more than that it needs the user. */
function words(s) {
  const waits = s.look.state === "wait";
  const said = waits ? s.look.question?.question || s.look.reason || T("agentNeedsYouHere") : T("agentDone");
  return isPrivate(s.profile)
    ? { title: T("privateDesk"), body: waits ? T("agentNeedsYouHere") : T("agentDone") }
    : { title: s.look.name, body: said };
}

/** `inFront()` tells whether the user is looking at the browser; `open(key)` shows them a Desk. */
function createHints({ inFront, open }) {
  const last = new Map(), shown = new Map();
  /** Kept until it no longer holds: a notification that is let go of forgets what a click on it means. */
  function say(s) {
    const hint = post({ ...words(s), silent: s.look.state === "done" });
    hint?.on("click", () => open(s.key));
    hint?.show();
    shown.set(s.key, hint);
  }
  return {
    /** The Desks have changed. */
    update() {
      for (const key of last.keys()) if (!spaces.has(key)) last.delete(key);
      for (const [key, hint] of shown) {
        if (last.has(key) && matter(spaces.get(key)) === last.get(key)) continue;
        hint?.close();
        shown.delete(key);
      }
      for (const s of spaces.values()) {
        const now = matter(s), before = last.get(s.key);
        last.set(s.key, now);
        if (now && before !== undefined && now !== before && prefs.notify && !inFront()) say(s);
      }
      const { wait } = counts();
      app.dock?.setBadge(wait ? String(wait) : "");
    },
  };
}

module.exports = { createHints };
