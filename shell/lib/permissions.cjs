// Electron groups both devices under "media", but the website and macOS decide per device.
const media = ["camera", "microphone"];

function devices(types) {
  return media.filter((kind) => types.includes(kind === "camera" ? "video" : "audio"));
}

function loadDecisions(perms, entries) {
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    if (!Array.isArray(entry)) continue;
    const [key, value] = entry;
    if (typeof key !== "string" || !["allow", "block"].includes(value)) continue;
    if (key.endsWith(" media")) {
      // An old Allow may have been for just one device. Ask again instead of granting both.
      if (value !== "block") continue;
      for (const kind of media) perms.set(key.replace(/media$/, kind), value);
    } else perms.set(key, value);
  }
}

// A device the user can still be asked about should not look blocked to a site's preflight.
function canUseDevice(decision, status) {
  return decision !== "block" && (status === "granted" || status === "not-determined");
}

module.exports = { media, devices, loadDecisions, canUseDevice };
