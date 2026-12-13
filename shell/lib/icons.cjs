// Site icons, fetched with the tab's own logins and handed to the interface as small pictures: a site that refuses
// requests from elsewhere, or only answers when signed in, still gets its icon.
const { nativeImage } = require("electron");
const { withDebugger } = require("./shared.cjs");

/** icon address -> Promise of a data: URL (or null), and the ones that arrived. */
const icons = new Map();
const iconData = new Map();

const LARGEST = 400000;
/**
 * The picture is loaded by the tab's own page, as one more of its resources: with its logins, in its session, past
 * whatever extensions filter requests there. A request made from this process instead brings the whole browser down
 * as soon as one does (Electron 43). Gives { type, bytes }, or null when the site has no such picture.
 */
function download(wc, url) {
  const loading = withDebugger(wc, async (send) => {
    const { frameTree } = await send("Page.getFrameTree");
    const { resource } = await send("Network.loadNetworkResource", {
      frameId: frameTree.frame.id,
      url,
      options: { disableCache: false, includeCredentials: true },
    });
    if (!resource.success || resource.httpStatusCode < 200 || resource.httpStatusCode > 299) return null;
    const type = Object.entries(resource.headers || {}).find(([name]) => name.toLowerCase() === "content-type")?.[1];
    const parts = [];
    for (let size = 0, eof = false; !eof && size <= LARGEST;) {
      const part = await send("IO.read", { handle: resource.stream });
      parts.push(Buffer.from(part.data, part.base64Encoded ? "base64" : "utf8"));
      size += parts.at(-1).length;
      eof = part.eof;
    }
    await send("IO.close", { handle: resource.stream });
    return { type: String(type || "").split(";")[0].trim().toLowerCase(), bytes: Buffer.concat(parts) };
  });
  const late = new Promise((_, no) => setTimeout(no, 6000, new Error("no answer")));
  return Promise.race([loading, late]);
}

async function fetchIcon(wc, u) {
  if (u.startsWith("data:image/")) return u.length < 60000 ? u : null;
  try {
    const got = await download(wc, u);
    if (!got || /html|json|text\/plain/.test(got.type)) return null;
    const { type, bytes: buf } = got;
    if (!buf.length || buf.length > LARGEST) return null;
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

function cachedIcon(wc, url) {
  if (icons.has(url)) return icons.get(url);
  const pending = fetchIcon(wc, url);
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

/** The icon of the page showing in `wc`. Never put a private page's URLs or images in the shared icon cache. */
async function findIcon(wc, page, urls, cache) {
  let origin;
  try {
    origin = new URL(page).origin;
  } catch {
    return null;
  }
  if (!/^https?:/.test(origin)) return null;
  const load = cache ? cachedIcon : fetchIcon;
  for (const u of [...urls.filter((x) => /^(https?:|data:image\/)/.test(x)), origin + "/favicon.ico"]) {
    const data = await load(wc, u);
    if (data) return { data, url: /^https?:/.test(u) ? u : "" };
  }
  return null;
}
const forgetIcons = () => {
  icons.clear();
  iconData.clear();
};

module.exports = { iconData, findIcon, forgetIcons };
