const wash = document.getElementById("wash");
const me = document.getElementById("me");
const arrow = document.getElementById("arrow");
const label = document.getElementById("label");
const trail = document.getElementById("trail");
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
const sweep = document.getElementById("sweep");
let state, glide, turn, pendingPress = false;

function reset() {
  glide = null;
  pendingPress = false;
  for (const a of me.getAnimations({ subtree: true })) a.cancel();
}

function press() {
  arrow.animate({ transform: ["scale(1)", "scale(.86)", "scale(1)"] }, { duration: 160, easing: "ease-in-out" });
}

function trace(dx, dy, distance, duration) {
  if (distance < 28) return;
  trail.style.rotate = Math.atan2(dy, dx) + "rad";
  trail.style.width = Math.min(147, distance * 0.42) + "px";
  arrow.animate({ rotate: ["0deg", (dx / distance) * 12 + "deg", "0deg"] }, duration);
  return trail.animate([
    { opacity: 0, clipPath: "inset(0 0 0 100%)" },
    { opacity: 1, clipPath: "inset(0)", offset: 0.16 },
    { opacity: 0.9, clipPath: "inset(0 0 0 35%)", offset: 0.52 },
    { opacity: 0, clipPath: "inset(0 0 0 100%)" },
  ], duration);
}

const move = (x, y) => `translate(${x}px, ${y}px)`;
// Start at the displayed position even if a new action interrupts a glide. The real mouse never waits.
function travel({ x, y }, animate) {
  const from = animate && me.getBoundingClientRect();
  reset();
  me.style.transform = move(x, y);
  if (!from) return;
  const dx = x - from.x, dy = y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 3) return;
  const duration = Math.min(460, 155 + distance * 0.36);
  const lift = Math.min(26, distance * 0.08);
  const path = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return move(from.x + dx * t, from.y + dy * t - 4 * lift * t * (1 - t));
  });
  const tail = trace(dx, dy, distance, duration);
  glide = me.animate({ transform: path }, { duration, easing: "cubic-bezier(.22,.76,.28,1)" });
  glide.onfinish = (event) => {
    if (event.target !== glide) return;
    glide = null;
    tail?.cancel();
    if (pendingPress) press();
    pendingPress = false;
  };
}

function fit({ x, y }) {
  label.classList.toggle("left", x + label.offsetWidth + 20 > innerWidth);
  label.classList.toggle("above", y + label.offsetHeight + 20 > innerHeight);
  arrow.style.scale = `${x > innerWidth - 20 ? -1 : 1} ${y > innerHeight - 20 ? -1 : 1}`;
}

reduce.addEventListener("change", reset);
addEventListener("resize", () => state?.point && fit(state.point));
browser.on("cursor", (next) => {
  const previous = state;
  state = next;
  document.body.hidden = !next;
  document.documentElement.classList.toggle("still", !!next?.still);
  if (next && previous?.left !== next.left) {
    wash.style.inset = `${next.top}px ${next.gutter}px ${next.gutter}px ${next.left}px`;
    wash.style.setProperty("--corner", (next.radius || 14) + "px");
  }
  if (next && (previous?.barX !== next.barX || previous?.barY !== next.barY || previous?.left !== next.left)) {
    wash.style.setProperty("--bar-x", next.barX - next.left + "px");
    wash.style.setProperty("--bar-y", next.barY - next.top + "px");
  }
  const animate = !!next && !next.still && !reduce.matches;
  if (!animate) { for (const a of sweep.getAnimations()) a.cancel(); }
  if (next && next.turn !== turn) {
    turn = next.turn;
    if (animate) {
      sweep.animate({ transform: ["translateY(70%)", "translateY(-70%)"], opacity: [0, 1, 1, 0] }, {
        duration: 1100,
        easing: "cubic-bezier(.4, 0, .3, 1)",
      });
    }
  }
  me.hidden = !next?.point;
  if (!next?.point) return reset();

  const { point, tabId } = next;
  const from = previous?.tabId === tabId && previous.left === next.left ? previous.point : null;
  if (!from || point.x !== from.x || point.y !== from.y || !animate) travel(point, animate && !!from);
  if (label.textContent !== next.label) label.textContent = next.label;
  fit(point);
  // The SDK sends the press immediately after its move. Let the arrow land before it dips.
  if (next.press && animate) {
    if (glide) pendingPress = true;
    else press();
  }
});
