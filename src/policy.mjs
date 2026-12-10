// What an agent script may ask the browser to do. Everything not listed is refused.
const DOMAINS = new Set([
  "Accessibility",
  "Console",
  "CSS",
  "DOM",
  "DOMDebugger",
  "DOMSnapshot",
  "Emulation",
  "Input",
  "Log",
  "Overlay",
  "Page",
  "Performance",
  "Runtime",
  "WebAudio",
  "Media",
  "Animation",
  "hostAutomated",
]);
// Network is limited so a script can watch its own traffic but not read or change the user's cookies.
const METHODS = new Set([
  "Browser.getVersion",
  "Browser.cancelDownload",
  "Network.enable",
  "Network.disable",
  "Network.setCacheDisabled",
  "Network.getResponseBody",
  "Network.emulateNetworkConditions",
  "Network.setBlockedURLs",
]);
const TARGET = new Set([
  "Target.getTargets",
  "Target.getTargetInfo",
  "Target.attachToTarget",
  "Target.detachFromTarget",
  "Target.closeTarget",
  "Target.setDiscoverTargets",
  "Target.setAutoAttach",
]);
// Page/Runtime commands that reach past the page itself.
const REFUSED = new Set(["Page.setBypassCSP", "Page.getCookies", "Page.deleteCookie", "Page.addCompilationCache"]);
// These carry raw Cookie and Set-Cookie headers, including HttpOnly ones.
const SECRET_EVENTS = new Set([
  "Network.requestWillBeSentExtraInfo",
  "Network.responseReceivedExtraInfo",
  "Network.responseReceivedEarlyHints",
]);

export const isTargetMethod = (method) => TARGET.has(method);
export const isSecretEvent = (method) => SECRET_EVENTS.has(method);

/** Returns a reason to refuse, or null. Target.* ids are checked by the caller, which knows the Desks. */
export function refusal(method, params = {}, atRoot = false) {
  if (typeof method !== "string") return "invalid command";
  if (TARGET.has(method)) {
    if (method === "Target.setAutoAttach" && atRoot) return "Target.setAutoAttach is only available on a page";
    return null;
  }
  if (REFUSED.has(method)) return `${method} is not available to agents`;
  if (method === "Page.navigate" && !allowedUrl(params.url)) {
    return `agents may not open ${String(params.url).split(":")[0]}: pages`;
  }
  if (METHODS.has(method)) return null;
  if (!atRoot && DOMAINS.has(method.split(".")[0])) return null;
  return `${method} is not available to agents`;
}

export function allowedUrl(url) {
  if (typeof url !== "string") return false;
  // Same normalization a browser applies before it reads the scheme.
  // deno-lint-ignore no-control-regex -- leading C0 controls and spaces are stripped, as browsers do
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\t\n\r]/g, "").replace(/^[\x00-\x20]+/, ""))?.[1]
    ?.toLowerCase();
  if (!scheme) return true;
  if (scheme === "about") return /^about:(blank|srcdoc)([?#]|$)/i.test(url.trim());
  return ["http", "https", "data", "blob"].includes(scheme);
}
