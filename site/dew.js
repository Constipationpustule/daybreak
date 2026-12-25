// Dew on the window of the start page. The sky stands behind the canvas, sharp; the canvas is the misted glass before it.
// The pointer wipes the mist away, the water it pushes together runs down, and the mist closes over again from the
// edges. Nothing is drawn while nothing moves.
window.createDew = function (canvas, { still = false } = {}) {
  const pen = canvas.getContext("2d");
  /** How long a wiped place stays clear before the mist creeps back, and how long that takes. */
  const CLEAR = 2600, CLOSE = 5200;
  const FINGER = 62, MOST_DROPS = 9, MOST_MARKS = 420;
  let width = 0, height = 0, scale = 1, sky = null, look = null, mist = null;
  /** Wiped places: a short stroke each, with its age. Drops: the water on its way down. */
  let marks = [], drops = [], frame = 0, last = 0, pushed = 0, hand = null;

  const sheet = (w, h) =>
    Object.assign(document.createElement("canvas"), { width: Math.ceil(w), height: Math.ceil(h) });
  const between = (from, to) => from + Math.random() * (to - from);

  /** Draws the sky as the page shows it: covering the window, standing on its lower edge. */
  function drawSky(to, w, h) {
    const size = Math.max(w / sky.width, h / sky.height);
    to.drawImage(sky, (w - sky.width * size) / 2, h - sky.height * size, sky.width * size, sky.height * size);
  }

  /** A bead of water: it shows the sky upside down, dark along its upper edge and lit along the lower one. */
  function drawDrop(to, x, y, r, tall = 1.12) {
    to.save();
    to.beginPath();
    to.ellipse(x, y, r, r * tall, 0, 0, 7);
    to.clip();
    const seen = Math.min(r * 16, height), across = seen / tall;
    const size = Math.max(width / sky.width, height / sky.height);
    const left = Math.min(Math.max(x - across / 2, 0), Math.max(width - across, 0)) - (width - sky.width * size) / 2;
    const top = Math.min(Math.max(y - seen / 2, 0), height - seen) - (height - sky.height * size);
    to.translate(x, y);
    to.scale(1, -1);
    to.drawImage(sky, left / size, top / size, across / size, seen / size, -r, -r * tall, 2 * r, 2 * r * tall);
    to.scale(1, -1);
    const shade = to.createLinearGradient(0, -r * tall, 0, r * tall);
    shade.addColorStop(0, "rgb(8 14 50 / 30%)");
    shade.addColorStop(0.4, "rgb(255 255 255 / 10%)");
    shade.addColorStop(1, "rgb(255 255 255 / 66%)");
    to.fillStyle = shade;
    to.fillRect(-r, -r * tall, 2 * r, 2 * r * tall);
    to.restore();
    to.fillStyle = "rgb(255 255 255 / 88%)";
    to.beginPath();
    to.ellipse(x - r * 0.32, y - r * tall * 0.48, r * 0.17, r * 0.12, -0.5, 0, 7);
    to.fill();
  }

  /** The misted glass, whole: the sky out of focus, milk over it, and the beads that hang there. Drawn once. */
  function breathe() {
    // Halved again and again, then enlarged the same way, the sky is as soft as a wide blur would make it.
    let soft = sheet(width / 2, height / 2);
    drawSky(soft.getContext("2d"), soft.width, soft.height);
    for (const part of [4, 8, 16, 32, 16, 8, 4]) {
      const next = sheet(width / part, height / part);
      next.getContext("2d").drawImage(soft, 0, 0, next.width, next.height);
      soft = next;
    }
    mist = sheet(width * scale, height * scale);
    const to = mist.getContext("2d");
    to.scale(scale, scale);
    to.imageSmoothingQuality = "high";
    to.drawImage(soft, 0, 0, width, height);
    to.fillStyle = look.mist;
    to.fillRect(0, 0, width, height);
    // What shines behind the mist still shines through it.
    to.globalCompositeOperation = "screen";
    to.globalAlpha = look.shine;
    to.drawImage(soft, 0, 0, width, height);
    to.globalCompositeOperation = "source-over";
    to.globalAlpha = 1;
    // The finest beads are only a bloom in the mist; a few have grown large enough to show the sky.
    for (let i = 0; i < width * height / 260; i++) {
      to.fillStyle = `rgb(255 255 255 / ${between(2, look.bloom)}%)`;
      to.beginPath();
      to.arc(between(0, width), between(0, height), between(0.35, 1.1), 0, 7);
      to.fill();
    }
    for (let i = 0; i < width * height / 42000; i++) {
      drawDrop(to, between(0, width), between(0, height), 2.1 + 2.8 * Math.random() ** 2, between(1, 1.12));
    }
  }

  function draw(now) {
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.globalCompositeOperation = "copy";
    pen.drawImage(mist, 0, 0);
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.lineCap = "round";
    const wide = (mark) => {
      const closing = Math.max(0, (now - mark.at - mark.clear) / mark.close);
      return mark.width * (1 - closing * closing);
    };
    // Water stands along the rim of a wiped place, so the rim is a line of light and not a blur.
    for (const [rim, mode, color] of [[1.5, "source-over", look.rim], [0, "destination-out", "#000"]]) {
      pen.globalCompositeOperation = mode;
      pen.strokeStyle = color;
      for (const mark of marks) {
        const line = wide(mark);
        if (line < 0.5) continue;
        pen.lineWidth = line + rim;
        pen.beginPath();
        pen.moveTo(mark.x, mark.y);
        pen.lineTo(mark.toX, mark.toY);
        pen.stroke();
      }
    }
    pen.globalCompositeOperation = "source-over";
    for (const drop of drops) drawDrop(pen, drop.x, drop.y, drop.r, 1.1 + Math.min(drop.speed / 500, 0.5));
  }

  function mark(x, y, toX, toY, line, clear, close) {
    if (marks.length >= MOST_MARKS) marks.shift();
    const made = { x, y, toX, toY, width: line, at: performance.now(), clear, close };
    marks.push(made);
    return made;
  }

  /** Lets a drop go at a place. It holds on, gives way, and grows smaller by the trail it leaves, which closes soon. */
  function release(x, y, r) {
    if (drops.length < MOST_DROPS) {
      drops.push({ x, y, r, speed: 0, wait: between(80, 700), lean: between(-0.08, 0.08) });
    }
  }

  function step(ms) {
    for (const drop of drops) {
      if ((drop.wait -= ms) > 0) continue;
      if (Math.random() < ms / 1500) {
        drop.speed *= 0.2;
        drop.wait = between(60, 420);
        drop.lean = between(-0.1, 0.1);
        continue;
      }
      drop.speed += (drop.r * 46 - drop.speed) * Math.min(ms / 420, 1);
      const { x, y } = drop, down = drop.speed * ms / 1000;
      drop.y += down;
      drop.lean += between(-0.02, 0.02);
      drop.lean *= 0.97;
      drop.x += down * drop.lean;
      drop.r -= down * 0.0052;
      // The trail is made of pieces a few points long, not of one for each frame.
      if (drop.trail && drop.y - drop.trail.y < 7) Object.assign(drop.trail, { toX: drop.x, toY: drop.y });
      else drop.trail = mark(x, y, drop.x, drop.y, drop.r * 1.2, 200, 2600);
    }
    drops = drops.filter((drop) => drop.r > 1.6 && drop.y < height + 20);
  }

  function tick(now) {
    step(Math.min(now - last, 40));
    last = now;
    marks = marks.filter((m) => now - m.at < m.clear + m.close);
    draw(now);
    frame = marks.length || drops.length ? requestAnimationFrame(tick) : 0;
  }
  function wake() {
    if (frame || !mist) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function wipe(x, y) {
    if (!mist || still) return;
    const from = hand;
    const far = from ? Math.hypot(x - from.x, y - from.y) : Infinity;
    if (far < 5) return;
    hand = { x, y };
    // A pointer that has only just come in, or comes back in from elsewhere, has not crossed the glass between.
    if (far > 420) return;
    mark(from.x, from.y, x, y, FINGER, CLEAR, CLOSE);
    pushed += far;
    if (pushed > 320) {
      pushed = 0;
      release(x + between(-16, 16), y + FINGER / 2 - 2, between(4.6, 7.4));
    }
    wake();
  }

  function fit() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!sky || !width || !height) return;
    scale = Math.min(devicePixelRatio, 2);
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    marks = [];
    drops = [];
    hand = null;
    breathe();
    draw(performance.now());
  }
  new ResizeObserver(fit).observe(canvas);

  return {
    /** The picture behind the glass, and how the glass before it looks: the colours of the mist and of a wiped place's
     *  rim, how much of the light comes through, and how white the finest beads are. */
    show(picture, glass) {
      sky = picture;
      look = glass;
      fit();
    },
    wipe,
    lift: () => (hand = null),
    /** A few drops give way by themselves. */
    drip(count) {
      if (still || !mist) return;
      for (let i = 0; i < count; i++) {
        release(between(0.06, 0.94) * width, between(0.04, 0.4) * height, between(4.6, 7));
      }
      wake();
    },
  };
};
