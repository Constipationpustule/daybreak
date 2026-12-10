// Shown inside every page of a Desk: a glow while the agent works, and a bar to take over or stop.
// Lives in a closed shadow root and only obeys real clicks, so the page itself cannot press the buttons.
(() => {
  if (window !== top) return;
  const MARK = "data-space-control";
  document.querySelectorAll(`[${MARK}]`).forEach((e) => e.remove()); // left by an earlier copy of this script
  let box, root, look = null, veiled = false, unveil;
  const send = (m) => {
    try {
      chrome.runtime.sendMessage(m).catch(() => {});
    } catch {}
  };

  const CSS = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
    .glow { position: fixed; inset: 0; pointer-events: none; animation: breathe 2.6s ease-in-out infinite;
      box-shadow: inset 0 0 0 2px rgba(108,140,255,.55), inset 0 0 44px 6px rgba(120,146,255,.4); }
    @keyframes breathe { 50% { opacity: .55; } }
    .bar { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; pointer-events: auto;
      max-width: calc(100vw - 32px); box-sizing: border-box; padding: 7px 8px 7px 12px; border-radius: 14px;
      background: rgba(58,58,62,.94); color: #fff; box-shadow: 0 8px 28px rgba(0,0,0,.28), 0 0 0 .5px rgba(255,255,255,.14) inset;
      font: 12px/1.25 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif; -webkit-font-smoothing: antialiased; user-select: none; }
    svg { width: 16px; height: 16px; flex: none; }
    .agent svg { animation: spin 1s steps(8) infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .text { min-width: 0; margin-right: 6px; }
    .name { font-weight: 600; max-width: 230px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .who { opacity: .68; font-size: 11px; white-space: nowrap; }
    button { all: unset; cursor: pointer; padding: 6px 10px; border-radius: 9px; font: inherit; font-weight: 600; font-size: 11.5px; white-space: nowrap; }
    button:hover { background: rgba(255,255,255,.12); }
    .stop { color: #ff6b60; background: rgba(0,0,0,.22); }
    .stop:hover { background: rgba(0,0,0,.4); }
    @media (prefers-reduced-motion: reduce) { .glow, .agent svg { animation: none; } }`;
  const SPIN = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">${
    [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
      `<path d="M8 1.4v3" opacity="${(0.2 + i * 0.115).toFixed(2)}" transform="rotate(${i * 45} 8 8)"/>`
    ).join("")
  }</svg>`;
  const PAUSE =
    `<svg viewBox="0 0 16 16" fill="currentColor"><rect x="4" y="3.2" width="2.8" height="9.6" rx="1"/><rect x="9.2" y="3.2" width="2.8" height="9.6" rx="1"/></svg>`;

  function render() {
    const on = look && look.state !== "done" && !veiled;
    if (!on) {
      if (box) box.style.display = "none";
      return;
    }
    if (!box || !box.isConnected) {
      box = document.createElement("div");
      box.setAttribute(MARK, "");
      box.setAttribute("aria-hidden", "true");
      root = box.attachShadow({ mode: "closed" });
      root.addEventListener("click", (e) => {
        const act = e.isTrusted && e.target.closest?.("button")?.dataset.act;
        if (act) {
          e.preventDefault();
          e.stopPropagation();
          send({ type: act });
        }
      });
      document.documentElement.append(box);
    }
    box.style.display = "";
    const agent = look.state === "agent";
    root.innerHTML = `<style>${CSS}</style>${agent ? `<div class="glow"></div>` : ""}
      <div class="bar ${agent ? "agent" : "user"}">${agent ? SPIN : PAUSE}
        <div class="text"><div class="name"></div><div class="who">${
      agent ? "Agent is in control" : "You are in control"
    }</div></div>
        <button data-act="toggle">${
      agent ? "Take over" : "Hand back"
    }</button><button class="stop" data-act="stop">Stop</button></div>`;
    root.querySelector(".name").textContent = look.name;
  }

  chrome.runtime.onMessage.addListener((m, _, reply) => {
    if (m.type === "look") {
      look = m.look;
      render();
      reply(true);
    }
    if (m.type === "veil") {
      veiled = m.on;
      clearTimeout(unveil);
      if (veiled) {
        unveil = setTimeout(() => {
          veiled = false;
          render();
        }, 3000);
      }
      render();
      reply(true);
    }
  });
  try {
    chrome.runtime.sendMessage({ type: "hello" }).then((l) => {
      look = l;
      render();
    }).catch(() => {});
  } catch {}
})();
