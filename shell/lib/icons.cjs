// Site icons, fetched here with the tab's own logins and handed to the interface as small pictures: a site that refuses
// requests from elsewhere, or only answers when signed in, still gets its icon.
const { nativeImage } = require("electron");

/** icon address -> Promise of a data: URL (or null), and the ones that arrived. */
const icons = new Map();
const iconData = new Map();

async function fetchIcon(ses, u) {
  if (u.startsWith("data:image/")) return u.length < 60000 ? u : null;
  try {
    const r = await ses.fetch(u, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) return null;
    const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (/html|json|text\/plain/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 400000) return null;
    const img = nativeImage.createFromBuffer(buf);
    if (!img.isEmpty()) {
      const small = Math.max(img.getSize().width, img.getSize().height) > 64
        ? img.resize({ width: 64, quality: "best" })
        : img;
      return "data:image/png;base64," + small.toPNG().toString("base64");
    }
    if (buf.length > 60000) return null;
    const head = buf.subarray(0, 300).toString("latin1");
    const mime = /^image\//.test(type)
      ? type
      : /<svg|<\?xml/i.test(head)
      ? "image/svg+xml"
      : buf[0] === 0 && buf[1] === 0 && buf[2] === 1
      ? "image/x-icon"
      : null;
    return mime ? `data:${mime};base64,${buf.toString("base64")}` : null;
  } catch {
    return null;
  }
}

function cachedIcon(ses, url) {
  if (icons.has(url)) return icons.get(url);
  const pending = fetchIcon(ses, url);
  if (icons.size >= 500) {
    const oldest = icons.keys().next().value;
    icons.delete(oldest);
    iconData.delete(oldest);
  }
  icons.set(url, pending);
  pending.then((data) => {
    if (data && icons.get(url) === pending) iconData.set(url, data);
  });
  return pending;
}

/** Private pages use their in-memory session only. Never put their URLs or images in the shared icon cache. */
async function findIcon(ses, page, urls, cache) {
  let origin;
  try {
    origin = new URL(page).origin;
  } catch {
    return null;
  }
  if (!/^https?:/.test(origin)) return null;
  const load = cache ? cachedIcon : fetchIcon;
  for (const u of [...urls.filter((x) => /^(https?:|data:image\/)/.test(x)), origin + "/favicon.ico"]) {
    const data = await load(ses, u);
    if (data) return { data, url: /^https?:/.test(u) ? u : "" };
  }
  return null;
}
const forgetIcons = () => {
  icons.clear();
  iconData.clear();
};

module.exports = { iconData, findIcon, forgetIcons };
