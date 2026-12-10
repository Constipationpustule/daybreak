// The language of the command line, the installer and the messages scripts get: what the browser's Settings say, or
// else the system's. Worked out only when something is about to be said, so a quiet `daybreak run` costs nothing.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { paths } from "./paths.mjs";
let zh;
function chinese() {
  const want = process.env.DAYBREAK_LANG;
  if (want) return /^zh/i.test(want);
  try {
    const lang = JSON.parse(readFileSync(join(paths.root, "electron-profile", "ui.json"), "utf8")).lang;
    if (lang && lang !== "system") return /^zh/i.test(lang);
  } catch {}
  if (process.platform === "darwin") {
    try {
      const out = execFileSync("defaults", ["read", "-g", "AppleLanguages"], {
        encoding: "utf8",
        timeout: 1500,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const m = out.match(/\(\s*"?([^",\s)]+)/);
      if (m) return /^zh/i.test(m[1]);
    } catch {}
  }
  return /^zh/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "");
}
/** The Chinese or the English, whichever we speak. */
export const say = (cn, en) => {
  zh ??= chinese();
  return zh ? cn : en;
};
