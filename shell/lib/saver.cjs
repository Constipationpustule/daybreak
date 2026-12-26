// Saving energy. While the Mac runs on its battery, or once that is low (Settings say which), pages nobody looks at
// stand still, the start page's window stays as it is, and no connection is made on a guess.
const { powerMonitor } = require("electron");
const { HIDDEN } = require("./shared.cjs");
const { prefs } = require("./prefs.cjs");

const LOW = 0.2;
/** How full the battery is, 0 to 1, as our own page is told: the main process cannot ask. */
let level = 1;
let on = false, refused = false, changed = () => {};

/** A test says for itself whether it runs on a battery. */
const unplugged = () => HIDDEN ? process.env.DAYBREAK_ON_BATTERY === "1" : powerMonitor.onBatteryPower;
function weigh() {
  const free = unplugged();
  if (!free) refused = false;
  const next = free && !refused && (prefs.saver === "unplugged" || (prefs.saver === "low" && level <= LOW));
  if (next === on) return;
  on = next;
  changed(on);
}

module.exports = {
  saving: () => on,
  /** Settings say something new, which counts from now on, whatever was refused before. */
  saverChosen() {
    refused = false;
    weigh();
  },
  batteryLevel: () => level,
  setBatteryLevel(v) {
    if (typeof v !== "number" || !(v >= 0 && v <= 1)) return;
    level = v;
    weigh();
  },
  /** Not this time: it comes back by itself once the Mac has been plugged in again. */
  refuseSaver() {
    refused = true;
    weigh();
  },
  watchPower(tell) {
    changed = tell;
    for (const event of ["on-battery", "on-ac", "resume"]) powerMonitor.on(event, weigh);
    weigh();
  },
};
