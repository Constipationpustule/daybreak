// Pictures and films come from a CDN. Where it cannot be reached, the page falls back to the copies beside it.
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/gh\/[^/]+\/[^/]+\/site\//;
const HERE = new URL(".", document.currentScript.src).href;
addEventListener("error", ({ target }) => {
  if (!(target instanceof HTMLImageElement || target instanceof HTMLVideoElement)) return;
  for (const source of target.closest("picture")?.querySelectorAll("source") ?? []) {
    source.srcset = source.srcset.replace(CDN, HERE);
  }
  for (const video of document.querySelectorAll("video[poster]")) video.poster = video.poster.replace(CDN, HERE);
  if (!CDN.test(target.src)) return;
  const playing = target.paused === false;
  target.src = target.src.replace(CDN, HERE);
  if (playing) target.play();
}, true);
