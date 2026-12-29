// The light round an agent's page and the dashes of its mark move without end, but so softly or on so small a spot that
// twenty pictures a second look the same as 120. Left to themselves they would have the whole window put together anew
// for every frame of the screen, so they are stopped, and a clock moves them on.
{
  const SLOW = new Set(["tide", "tick"]), EVERY = 1000 / 20;
  const moving = new Set();
  let clock, last;
  const step = () => {
    const now = performance.now();
    // One whose element is gone or hidden has ended. All are asked before the first is moved, since each question after
    // a move would have the styles of the page worked out anew.
    for (const animation of moving) if (animation.playState === "idle") moving.delete(animation);
    for (const animation of moving) animation.currentTime += now - last;
    last = now;
    if (!moving.size) clock = clearInterval(clock);
  };
  addEventListener("animationstart", ({ target, animationName }) => {
    if (!SLOW.has(animationName)) return;
    for (const animation of target.getAnimations({ subtree: true })) {
      if (!SLOW.has(animation.animationName)) continue;
      animation.pause();
      moving.add(animation);
    }
    if (clock) return;
    last = performance.now();
    clock = setInterval(step, EVERY);
  });
}
