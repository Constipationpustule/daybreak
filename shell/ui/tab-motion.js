// The native page resizes once. Animate the sidebar contents independently of its bounds.
window.createTabMotion = function ({ calm, reducedMotion, easing }) {
  const rail = document.getElementById("tabRail");
  const strip = document.getElementById("tabs");
  const add = document.getElementById("newTab");
  const desk = document.getElementById("spaceBtn");
  const running = new Set();

  function stop() {
    for (const animation of running) animation.cancel();
    running.clear();
  }
  reducedMotion.addEventListener("change", stop);
  document.addEventListener("visibilitychange", stop);

  function play(element, frames, options = {}) {
    const animation = element.animate(frames, { duration: 190, easing, ...options });
    running.add(animation);
    animation.onfinish = animation.oncancel = () => running.delete(animation);
  }

  function fold(collapsed) {
    const start = collapsed ? "0 -12px" : "0 12px";
    const frames = [{ translate: start, opacity: .55 }, { translate: "0 0", opacity: 1 }];
    play(strip, frames, { duration: 220 });
    play(add, frames, { duration: 220 });
    play(desk, [{ translate: collapsed ? "0 -6px" : "-6px 0", opacity: .25 }, { translate: "0 0", opacity: 1 }]);
    if (!collapsed) {
      play(rail, [{ clipPath: "inset(0 calc(100% - 56px) 0 0)" }, { clipPath: "inset(0)" }], { duration: 215 });
    }
  }

  // Only sample rows in the scroll viewport, before and after a single insertion or removal.
  function positions() {
    const rows = new Map();
    const first = strip.firstElementChild;
    if (!first) return rows;
    const step = first.nextElementSibling ? first.nextElementSibling.offsetTop - first.offsetTop : first.offsetHeight;
    if (step <= 0) return rows;
    let row = strip.children[Math.floor(strip.scrollTop / step)];
    const end = Math.ceil(strip.clientHeight / step) + 1;
    for (let i = 0; row && i < end; i++, row = row.nextElementSibling) {
      rows.set(row, row.getBoundingClientRect().top);
    }
    rows.set(add, add.getBoundingClientRect().top);
    return rows;
  }

  function slideRows(before) {
    for (const [row, top] of positions()) {
      const delta = before.get(row) - top;
      if (delta && Math.abs(delta) <= 48) {
        play(row, [{ translate: "0 " + delta + "px" }, { translate: "0 0" }]);
      }
    }
  }

  function moveMarker(from, to) {
    if (!from || !to) return;
    // Cap the distance for long jumps so the marker never travels through the entire list.
    const offset = Math.max(-72, Math.min(72, from.offsetTop - to.offsetTop));
    play(to, [{ transform: "translateY(" + offset + "px) scaleY(.55)" }, { transform: "none" }], {
      pseudoElement: "::before",
      duration: 210,
    });
  }

  let lastEdit = -Infinity;
  // Capture the old positions before the DOM update. The returned function reads the final layout.
  function prepare(before, after, resized, reordered) {
    if (!before || before.space.key !== after.space.key || after.panel || calm()) return stop();
    if (!resized && !reordered && before.active === after.active) return;
    const vertical = !!after.strip?.left;
    const count = after.tabs.length - before.tabs.length;
    // During a burst of opens/closes, keep the next close button still under the pointer.
    if (count) {
      const now = performance.now();
      const rapid = now - lastEdit < 120;
      lastEdit = now;
      if (rapid || Math.abs(count) > 1) return stop();
    }
    const shift = vertical && !resized && Math.abs(count) === 1;
    const rows = shift && positions();
    const old = strip.querySelector(".on");
    stop();
    return () => {
      if (resized) {
        if (vertical && before.strip?.left && before.strip.collapsed !== after.strip.collapsed) {
          fold(after.strip.collapsed);
        }
        return;
      }
      const active = strip.querySelector(".on");
      if (count === 1 && active && !before.tabs.some((t) => t.id === after.active)) {
        play(active, [{ opacity: 0, translate: vertical ? "-6px 0" : "0 -4px" }, { opacity: 1, translate: "0 0" }]);
      }
      if (rows) slideRows(rows);
      else if (vertical && !reordered) moveMarker(old, active);
    };
  }
  return { prepare, stop };
};
