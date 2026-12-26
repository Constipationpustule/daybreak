// A window opens on the sky, and the scrolling lets the hours go by in it: evening comes, a sentence comes apart into
// points of light that are the stars of the night, and the stars come together as the next line. In the morning the
// window closes again. Without WebGL, or where less motion is wanted, the style sheet shows still skies.
(() => {
  const night = document.querySelector(".night");
  const views = [...night.querySelectorAll(".view")];
  if (
    matchMedia("(prefers-reduced-motion: reduce)").matches || !document.createElement("canvas").getContext("webgl2")
  ) return;
  night.classList.add("live");
  // A point of light: from its place in the first line, by way of its place among the stars, to its place in the second.
  const POINT = `#version 300 es
    in vec2 from, star, to;
    in vec4 luck;
    uniform vec2 size;
    uniform float scale, part, meet, whole;
    out vec4 tone;
    float soft(float x) { return x * x * (3.0 - 2.0 * x); }
    void main() {
      float go = soft(clamp((part - luck.x * 0.5) / 0.5, 0.0, 1.0));
      float come = soft(clamp((meet - luck.y * 0.45) / 0.55, 0.0, 1.0));
      vec2 way = mix(from, star, vec2(go, go * go));
      way.x += sin(go * 3.1416) * (luck.z - 0.5) * size.x * 0.16;
      vec2 at = mix(way, to, come);
      at.y += sin(come * 3.1416) * (luck.w - 0.5) * size.y * 0.12;
      gl_Position = vec4(at / size * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
      float text = max(1.0 - go, come);
      float star_ = 0.8 + 2.2 * luck.w * luck.w * luck.w;
      gl_PointSize = scale * mix(star_ + sin(go * 3.1416) * 1.6, 1.9, text);
      vec3 light = mix(vec3(0.78, 0.86, 1.0), vec3(1.0), luck.z);
      tone = vec4(mix(vec3(1.0), light, go), 1.0) * mix(0.1 + 0.9 * luck.w * luck.w * luck.w, 1.0, text);
      // Once the words are whole their points go; a star that belongs to no word stays.
      tone *= luck.y > 1.0 ? go : 1.0 - whole * come;
    }`;
  const DOT = `#version 300 es
    precision mediump float;
    in vec4 tone;
    uniform float shown;
    out vec4 color;
    void main() { color = tone * smoothstep(0.5, 0.32, length(gl_PointCoord - 0.5)) * shown; }`;

  const between = (x, a, b) => Math.min(Math.max((x - a) / (b - a), 0), 1);
  const ease = (x) => x * x * (3 - 2 * x);

  /** Where the ink of an element's lines is, in points `step` apart, measured from the view's corner. */
  function inkOf(element, view, step) {
    const sheet = document.createElement("canvas"), pen = sheet.getContext("2d", { willReadFrequently: true });
    const corner = view.getBoundingClientRect();
    sheet.width = corner.width;
    sheet.height = corner.height;
    const look = getComputedStyle(element);
    pen.font = `${look.fontWeight} ${look.fontSize} ${look.fontFamily}`;
    // Each letter is drawn where the browser has put it, whatever it did about lines and spacing.
    const range = document.createRange(), node = element.firstChild;
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText("x");
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      const box = range.getBoundingClientRect();
      pen.fillText(node.data[i], box.x - corner.x, box.y - corner.y + (box.height + up - down) / 2);
    }
    const { data } = pen.getImageData(0, 0, sheet.width, sheet.height), points = [];
    for (let y = 0; y < sheet.height; y += step) {
      for (let x = 0; x < sheet.width; x += step) {
        if (data[(Math.floor(y) * sheet.width + Math.floor(x)) * 4 + 3] > 110) points.push([x, y]);
      }
    }
    return points;
  }

  function stage(view) {
    const track = view.parentElement,
      dawn = track.classList.contains("morning"),
      hours = view.querySelectorAll("img"),
      sun = view.querySelector(".sun");
    const canvas = view.querySelector("canvas"), gl = canvas.getContext("webgl2", { antialias: false });
    const said = view.querySelector(".said"), next = view.querySelector(".next"), rest = view.querySelector(".rest");
    const build = (...sources) => {
      const program = gl.createProgram();
      sources.forEach((source, i) => {
        const shader = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      });
      gl.linkProgram(program);
      const places = {};
      return { program, at: (name) => places[name] ??= gl.getUniformLocation(program, name) };
    };
    const dots = build(POINT, DOT), buffer = gl.createBuffer(), lit = gl.createVertexArray();
    let count = 0, drawn = -1, near = false, ready = false, width = 0, height = 0, scale = 1;

    function measure() {
      if (!near) return;
      scale = Math.min(devicePixelRatio, 2);
      width = view.clientWidth;
      height = view.clientHeight;
      canvas.width = width * scale;
      canvas.height = height * scale;
      const step = width < 700 ? 1.5 : 2, a = said ? inkOf(said, view, step) : [], b = inkOf(next, view, step);
      // Some stars belong to no letter, and stay where they are.
      count = Math.max(a.length, b.length) + 260;
      const all = new Float32Array(count * 10);
      let seed = 7;
      const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647;
      const pick = (list) => list[Math.floor(chance() * list.length)];
      for (let i = 0; i < count; i++) {
        const alone = i >= count - 260;
        const star = [chance() * width, chance() ** 1.2 * height * 0.8];
        const from = alone || !said ? star : a[i] ?? pick(a), to = alone ? star : b[i] ?? pick(b);
        all.set([...from, ...star, ...to, chance(), alone ? 9 : chance(), chance(), chance()], i * 10);
      }
      gl.bindVertexArray(lit);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW);
      [["from", 2, 0], ["star", 2, 8], ["to", 2, 16], ["luck", 4, 24]].forEach(([name, parts, offset]) => {
        const place = gl.getAttribLocation(dots.program, name);
        gl.enableVertexAttribArray(place);
        gl.vertexAttribPointer(place, parts, gl.FLOAT, false, 40, offset);
      });
      drawn = -1;
      draw();
    }

    // The pictures are 1920 by 1200 and fill the view from its lower edge; the sun has its place in them.
    function shine(high, shown) {
      const wide = Math.max(width / 1920, height / 1200), size = 66 * wide;
      const x = (width - 1920 * wide) * (dawn ? 0.9 : 0.1) + (dawn ? 1513 : 407) * wide;
      const y = height - (100 + 400 * high) * wide;
      sun.style.cssText =
        `width: ${size}px; height: ${size}px; font-size: ${size}px; opacity: ${shown}; transform: translate(${
          x - size / 2
        }px, ${y - size / 2}px)`;
      // Clear of the clouds it needs none in front of it, and they never show before the sky they belong to.
      hours[3].style.visibility = high > 0.45 || !shown || !ready ? "hidden" : "";
    }

    function draw() {
      if (!near) return;
      const { top, height: long } = track.getBoundingClientRect();
      const way = Math.min(Math.max(-top, -height), long);
      if (way === drawn) return;
      drawn = way;
      const pinned = between(way, 0, long - height);
      const part = dawn ? 1 : between(pinned, 0.1, 0.45);
      const meet = dawn ? between(pinned, 0, 0.36) : between(pinned, 0.5, 0.78);
      if (dawn) {
        hours[0].style.opacity = ease(between(way, -height * 0.7, height * 0.1));
        hours[1].style.opacity = ease(between(pinned, 0.2, 0.4));
        hours[2].style.opacity = ease(between(pinned, 0.6, 0.8));
        shine(between(pinned, 0.4, 0.8), between(pinned, 0.4, 0.44));
      } else {
        hours[1].style.opacity = ease(between(pinned, 0, 0.2));
        hours[2].style.opacity = ease(between(pinned, 0.42, 0.64)) * (1 - ease(between(pinned, 0.84, 1)));
        shine(1 - between(pinned, 0, 0.4), 1 - between(pinned, 0.38, 0.42));
        // By then it is the night itself that shows, not the evening behind it.
        hours[0].style.visibility = hours[1].style.visibility = pinned > 0.64 ? "hidden" : "";
      }
      // As a window it is as wide as the page's text, and it opens until there is no frame left.
      const shut = 1 - ease(dawn ? 1 - between(pinned, 0.8, 1) : between(way, -height * 0.45, height * 0.2));
      const side = Math.max((width - 1180) / 2, 24) * shut;
      view.style.clipPath = shut
        ? `inset(${84 * shut}px ${side}px ${36 * shut}px round ${34 * Math.min(shut * 4, 1)}px)`
        : "";
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // The words themselves stand in while they are whole, as text is sharper than points.
      if (said) said.style.opacity = part > 0 ? 0 : 1;
      const words = between(meet, 0.84, 0.97), whole = between(meet, 0.95, 1);
      next.style.opacity = words;
      if (rest) rest.style.opacity = whole;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(dots.program);
      gl.uniform2f(dots.at("size"), width, height);
      gl.uniform1f(dots.at("scale"), scale);
      gl.uniform1f(dots.at("part"), part);
      gl.uniform1f(dots.at("meet"), meet);
      gl.uniform1f(dots.at("whole"), whole);
      gl.uniform1f(dots.at("shown"), said && part === 0 ? 0 : 1);
      gl.bindVertexArray(lit);
      gl.drawArrays(gl.POINTS, 0, count);
    }

    // The pictures are kept only while the view is near.
    new IntersectionObserver(([{ isIntersecting }]) => {
      near = isIntersecting;
      if (near) measure();
      else canvas.width = canvas.height = 0;
    }, { rootMargin: "50%" }).observe(track);
    hours[1].decode().then(() => {
      ready = true;
      drawn = -1;
      draw();
    }, () => {});
    new ResizeObserver(() => (view.clientWidth !== width || view.clientHeight !== height) && measure()).observe(view);
    return draw;
  }

  document.fonts.ready.then(() => {
    const draws = views.map(stage);
    let asked = false;
    addEventListener("scroll", () => {
      if (asked) return;
      asked = true;
      requestAnimationFrame(() => {
        asked = false;
        for (const draw of draws) draw();
      });
    }, { passive: true });
  });
})();
