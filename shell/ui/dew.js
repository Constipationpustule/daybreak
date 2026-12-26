// Dew on the window of the start page. The sky stands behind the canvas, sharp; the canvas is the misted glass before it.
// The pointer wipes the mist away, the water it pushes aside stands along the edge or runs down, and the mist closes over
// again. The water is not painted: the drops add up to a surface, those that touch run together, and every point of it
// bends the view as a lens does, so that each drop holds the sky upside down. Nothing is drawn while nothing moves, and
// a window that stands still, or that nobody sees, gives the graphics memory back and leaves a picture in its place.
// `covers` are the page's own panes on the glass. What lies under them is drawn soft and dry here, so that they need no
// blur of their own, which would be worked out over and over for every frame.
window.createDew = function (canvas, { still = false, covers = [] } = {}) {
  /** How long a wiped place stays clear before the mist creeps back, and how long that takes. */
  const CLEAR = 2600, CLOSE = 5200;
  const FINGER = 58, MOST_DROPS = 7, MOST_MARKS = 1600, MOST_WATER = 420;
  /** Out of sight for this long, the window keeps nothing at all, in ms. */
  const FORGOTTEN = 8000;
  let gl = null,
    tools = null,
    width = 0,
    height = 0,
    scale = 1,
    sky = null,
    look = null,
    sheets = null,
    resting,
    helpless = false;
  /** Wiped places: short straight pieces, each with its age. Water stands on the glass; drops are on their way down. */
  let marks = [], water = [], drops = [], frame = 0, last = 0, drawn = 0, wiped = 0, pushed = 0, hand = null;
  const between = (from, to) => from + Math.random() * (to - from);

  const PLACE = `#version 300 es
    precision highp float;
    uniform vec2 size;
    in vec2 corner;
    vec4 place(vec2 at) { return vec4(at.x / size.x * 2. - 1., 1. - at.y / size.y * 2., 0, 1); }`;
  /** The wiped places: how clear the glass is, 0 to 1, with an edge that is soft and not quite straight. */
  const WIPED = [
    `${PLACE}
    in vec4 ends;
    in float wide;
    out vec2 at;
    flat out vec4 line;
    flat out float half_;
    void main() {
      vec2 middle = (ends.xy + ends.zw) / 2.;
      at = middle + corner * (abs(ends.zw - ends.xy) / 2. + wide / 2. + 5.);
      line = ends;
      half_ = wide / 2.;
      gl_Position = place(at);
    }`,
    `#version 300 es
    precision highp float;
    in vec2 at;
    flat in vec4 line;
    flat in float half_;
    out vec4 clear;
    void main() {
      vec2 way = line.zw - line.xy, from = at - line.xy;
      float far = distance(from, way * clamp(dot(from, way) / max(dot(way, way), .001), 0., 1.));
      float wave = sin(at.x * .13 + sin(at.y * .09) * 2.) * sin(at.y * .11 + sin(at.x * .07) * 2.);
      float soft = min(4., half_);
      clear = vec4(smoothstep(half_ + soft * .7, half_ - soft, far + wave * min(.7, half_ * .12)));
    }`,
  ];
  /** The water: every drop adds a hill, highest in its middle, and how large the drop is. */
  const WATER = [
    `${PLACE}
    in vec4 drop;
    in float runs;
    out vec2 at;
    flat out vec3 kind;
    void main() {
      at = corner * vec2(1.35, 1.9);
      kind = vec3(drop.zw, runs);
      gl_Position = place(drop.xy + at * drop.z);
    }`,
    `#version 300 es
    precision highp float;
    in vec2 at;
    flat in vec3 kind;
    out vec4 hill;
    void main() {
      float r = kind.x, seed = kind.y, runs = kind.z;
      vec2 p = at;
      // A running drop is drawn out above and heavy below.
      float up = max(-p.y, 0.);
      p.x *= 1. + runs * .13 * up * up;
      p.y *= p.y < 0. ? 1. - .27 * runs : 1. + .05 * runs;
      // None is round, a large one least of all.
      float angle = atan(p.y, p.x), rough = smoothstep(2., 11., r) * (1. - runs * .6);
      float outline = 1. + (.025 + .045 * rough) * cos(2. * angle + seed) + .04 * rough * cos(3. * angle + seed * 2.3) +
        .018 * rough * cos(5. * angle + seed * 4.1);
      float left = max(1. - dot(p, p) / (outline * outline), 0.);
      hill = vec4(left * left, left * left * r, 0, 0);
    }`,
  ];
  /** The glass as it is seen: the mist where it was not wiped, and the water on it. */
  const GLASS = [
    `#version 300 es
    in vec2 corner;
    void main() { gl_Position = vec4(corner, 0, 1); }`,
    `#version 300 es
    precision highp float;
    uniform sampler2D scene, mist, wiped, hills;
    uniform vec2 pixels;
    uniform float scale;
    uniform vec3 ground, light;
    uniform vec4 covers[2];
    out vec4 color;
    /** Whether a place lies under one of the panes, which are rounded at both ends. */
    float covered(vec2 at) {
      float under = 0.;
      for (int i = 0; i < 2; i++) {
        vec4 pane = covers[i];
        float round_ = pane.w / 2.;
        vec2 out_ = max(abs(at - pane.xy - pane.zw / 2.) - pane.zw / 2. + round_, 0.);
        under = max(under, clamp(round_ - length(out_) + .5, 0., 1.));
      }
      return under;
    }
    /** What a pane lets through: the glass behind it, soft, with its wiped places, and a little richer in colour. */
    vec3 through(vec2 uv) {
      float clear = 0.;
      for (int i = 0; i < 9; i++) {
        vec2 aside = vec2(i % 3 - 1, i / 3 - 1);
        clear += textureLod(wiped, uv + aside * 16. * scale / pixels, 3.).r * (2. - abs(aside.x)) * (2. - abs(aside.y)) / 16.;
      }
      vec3 seen = mix(texture(mist, uv).rgb, textureLod(scene, uv, 3.).rgb, clear);
      return mix(vec3(dot(seen, vec3(.213, .715, .072))), seen, 1.3);
    }
    float hill(vec2 at) { return sqrt(max(texture(hills, at / pixels).r, 0.)); }
    void main() {
      vec2 at = gl_FragCoord.xy, uv = at / pixels;
      float grain = fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453) / 255.;
      float under = covered(vec2(at.x, pixels.y - at.y));
      float misted = 1. - texture(wiped, uv).r;
      // What stands on the glass keeps a little light from it.
      float shade = smoothstep(.44, .8, hill(at + vec2(0, 1.1 * scale)));
      vec3 glass = texture(mist, uv).rgb * (1. - .08 * shade) + grain;
      color = vec4(glass * misted, misted);
      if (under > 0.) color = mix(color, vec4(through(uv) + grain, 1), under);

      float high = hill(at);
      float sharp = max(fwidth(high), .0001);
      // Most of the glass is dry.
      if (high + sharp < .5 || under == 1.) return;
      vec2 slope = vec2(hill(at + vec2(1, 0)) - hill(at - vec2(1, 0)), hill(at + vec2(0, 1)) - hill(at - vec2(0, 1))) / 2.;
      vec2 sum = texture(hills, uv).rg;
      float steep = length(slope), out_ = clamp(steep * sum.g / sum.r * scale * .7071, 0., 1.);
      vec2 away = steep > .00001 ? -slope / steep : vec2(0);
      // The surface is a cap of a ball: flat in the middle, and steep where it meets the glass.
      float tilt = out_ / sqrt(1.5 - out_ * out_);
      vec3 facing = normalize(vec3(away * tilt, 1));
      // Through it the view is turned over, and at the edge it reaches past the sky to the dark ground.
      vec2 seen = uv - away * tilt * vec2(.42 * pixels.y / pixels.x, .5);
      vec3 view = texture(scene, clamp(seen, .004, .996), 1.6).rgb;
      view = mix(view, ground, .7 * smoothstep(.02, -.4, seen.y));
      // Light that meets the surface at a low angle is turned away, most of it above; below it gathers.
      view *= 1. - smoothstep(.7, 1., out_) * (.24 + .16 * away.y);
      view += (light - view) * smoothstep(.25, .95, out_) * max(-away.y, 0.) * .4;
      vec3 half_ = normalize(vec3(-.42, .62, 1.05));
      float shine = pow(max(dot(facing, half_), 0.), 160.);
      view += shine * .95 + pow(max(dot(facing, normalize(vec3(.5, -.62, 1.))), 0.), 60.) * .12;
      float edge = clamp((high - .5) / sharp + .5, 0., 1.) * (1. - under);
      color = mix(color, vec4(min(view, 1.), 1), edge);
    }`,
  ];

  function program([vertex, fragment], ...inputs) {
    const made = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(made, shader);
    }
    gl.linkProgram(made);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made));
    const shape = gl.createVertexArray(), rows = gl.createBuffer();
    gl.bindVertexArray(shape);
    gl.bindBuffer(gl.ARRAY_BUFFER, tools.square);
    const corner = gl.getAttribLocation(made, "corner");
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    // One row for each piece or drop: four numbers, then one.
    gl.bindBuffer(gl.ARRAY_BUFFER, rows);
    inputs.forEach((name, i) => {
      const input = gl.getAttribLocation(made, name);
      gl.enableVertexAttribArray(input);
      gl.vertexAttribPointer(input, i ? 1 : 4, gl.FLOAT, false, 20, i * 16);
      gl.vertexAttribDivisor(input, 1);
    });
    const at = {};
    for (let i = gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i--;) {
      const { name } = gl.getActiveUniform(made, i);
      at[name] = gl.getUniformLocation(made, name);
    }
    return { made, shape, rows, at };
  }
  function texture(unit) {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, made);
    for (
      const [name, value] of [["MIN_FILTER", "LINEAR"], ["MAG_FILTER", "LINEAR"], ["WRAP_S", "CLAMP_TO_EDGE"], [
        "WRAP_T",
        "CLAMP_TO_EDGE",
      ]]
    ) gl.texParameteri(gl.TEXTURE_2D, gl[`TEXTURE_${name}`], gl[value]);
    return made;
  }
  /** Everything the graphics processor needs, or nothing where it cannot add up the water. */
  function prepare() {
    if (tools) return true;
    if (helpless) return false;
    replace(sheet(width * scale, height * scale));
    gl = canvas.getContext("webgl2", { antialias: false, depth: false });
    if (!gl?.getExtension("EXT_color_buffer_half_float") && !gl?.getExtension("EXT_color_buffer_float")) {
      // Where the graphics processor cannot help, the glass is only misted.
      helpless = true;
      Object.assign(canvas.style, { backdropFilter: "blur(30px)", background: look.mist });
      return false;
    }
    canvas.addEventListener("webglcontextlost", lost);
    tools = { square: gl.createBuffer() };
    gl.bindBuffer(gl.ARRAY_BUFFER, tools.square);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    tools.wipe = program(WIPED, "ends", "wide");
    tools.water = program(WATER, "drop", "runs");
    tools.glass = program(GLASS);
    tools.textures = ["scene", "mist", "wiped", "hills"].map((_, unit) => texture(unit));
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    sheets.forEach((picture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    });
    const room = (unit, w, h, ...kind) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.texImage2D(gl.TEXTURE_2D, 0, kind[0], w, h, 0, kind[1], kind[2], null);
      const made = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, made);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tools.textures[unit], 0);
      return made;
    };
    tools.wiped = room(2, canvas.width >> 1, canvas.height >> 1, gl.R8, gl.RED, gl.UNSIGNED_BYTE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    tools.hills = room(3, canvas.width, canvas.height, gl.RG16F, gl.RG, gl.HALF_FLOAT);
    return true;
  }
  const sheet = (w, h) =>
    Object.assign(document.createElement("canvas"), { width: Math.ceil(w), height: Math.ceil(h) });
  /** Puts another canvas in the place of this one, and gives back all that this one held. */
  function replace(next) {
    const old = gl;
    gl = tools = null;
    cancelAnimationFrame(frame);
    frame = 0;
    canvas.replaceWith(next);
    canvas = next;
    old?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  /** The graphics processor has started afresh, and everything has to be handed to it again. */
  function lost({ target }) {
    if (target !== canvas) return;
    replace(sheet(1, 1));
    wake();
  }
  /** Once nothing moves, a picture of the glass takes its place. It has to be taken in the turn that draws. */
  function rest() {
    if (frame || !tools) return;
    draw(performance.now());
    const picture = sheet(canvas.width, canvas.height);
    picture.getContext("2d").drawImage(canvas, 0, 0);
    replace(picture);
  }
  /** Draws the glass as it is now, and leaves it at that unless something moves. */
  function paint() {
    if (!sheets || !prepare()) return;
    draw(performance.now());
    clearTimeout(resting);
    resting = setTimeout(rest, 600);
  }
  document.addEventListener("visibilitychange", () => {
    clearTimeout(resting);
    if (document.hidden) {
      resting = setTimeout(() => {
        marks = [];
        drops = [];
        replace(sheet(1, 1));
      }, FORGOTTEN);
    } else if (canvas.clientWidth !== width || canvas.clientHeight !== height) fit();
    else if (tools || canvas.width === 1) wake();
  });

  /** The sky as the page shows it, covering the window and standing on its lower edge; and the same behind the mist. */
  function breathe() {
    const scene = sheet(320, 320 * height / width), size = Math.max(scene.width / sky.width, scene.height / sky.height);
    const [w, h] = [sky.width * size, sky.height * size];
    scene.getContext("2d").drawImage(sky, (scene.width - w) / 2, scene.height - h, w, h);
    // Halved again and again, then enlarged the same way, the sky is as soft as a wide blur would make it.
    let soft = scene;
    for (const part of [2, 4, 8, 16, 8, 4, 2, 1]) {
      const next = sheet(scene.width / part, scene.height / part);
      next.getContext("2d").drawImage(soft, 0, 0, next.width, next.height);
      soft = next;
    }
    const mist = sheet(scene.width, scene.height), to = mist.getContext("2d");
    to.drawImage(soft, 0, 0);
    to.fillStyle = look.mist;
    to.fillRect(0, 0, mist.width, mist.height);
    // What shines behind the mist still shines through it.
    to.globalCompositeOperation = "screen";
    to.globalAlpha = look.shine;
    to.drawImage(soft, 0, 0);
    return [scene, mist];
  }
  /** Water that hangs there: more of it towards the sides, for in the middle the page has something to say. */
  function hang(born) {
    const side = Math.random() ** 1.3 * 0.36,
      x = width * (Math.random() < 0.5 ? side : 1 - side),
      y = between(0, height);
    const r = 1.3 + 7.2 * Math.random() ** 3;
    const add = (one) => water.push({ ...one, seed: between(0, 6.3), born, grow: 2400, life: Infinity });
    add({ x, y, r });
    // Beside a large one stand small ones that it has not taken yet.
    for (let n = between(0, r * 0.7); n > 1; n--) {
      const far = r * between(1.3, 4), angle = between(0, 6.3);
      add({ x: x + Math.cos(angle) * far, y: y + Math.sin(angle) * far, r: between(0.9, 0.9 + r * 0.24) });
    }
  }

  function draw(now) {
    drawn = now;
    const rows = (tool, list) => {
      gl.useProgram(tool.made);
      gl.bindVertexArray(tool.shape);
      gl.uniform2f(tool.at.size, width, height);
      gl.bindBuffer(gl.ARRAY_BUFFER, tool.rows);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list.flat()), gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, list.length);
    };
    gl.enable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, tools.wiped);
    gl.viewport(0, 0, canvas.width >> 1, canvas.height >> 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendEquation(gl.MAX);
    const open = marks.map((mark) => {
      const closing = Math.max(0, (now - mark.at - mark.clear) / mark.close);
      return [mark.x, mark.y, mark.toX, mark.toY, mark.width * (1 - closing * closing)];
    });
    rows(tools.wipe, open.filter((row) => row[4] > 0.5));
    gl.activeTexture(gl.TEXTURE2);
    gl.generateMipmap(gl.TEXTURE_2D);

    gl.bindFramebuffer(gl.FRAMEBUFFER, tools.hills);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendEquation(gl.FUNC_ADD);
    gl.blendFunc(gl.ONE, gl.ONE);
    // The hill of a drop reaches further than the drop is seen.
    const seen = [
      ...water.map((one) => [one.x, one.y, sizeOf(one, now) * Math.SQRT2, one.seed, 0]),
      ...drops.map((one) => [one.x, one.y, one.r * Math.SQRT2, one.seed, Math.min(1, 0.25 + one.speed / 160)]),
    ];
    rows(tools.water, seen.filter((row) => row[2] > 0.3));

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.BLEND);
    const { made, shape, at } = tools.glass;
    gl.useProgram(made);
    gl.bindVertexArray(shape);
    ["scene", "mist", "wiped", "hills"].forEach((name, unit) => gl.uniform1i(at[name], unit));
    gl.uniform2f(at.pixels, canvas.width, canvas.height);
    gl.uniform1f(at.scale, scale);
    gl.uniform3fv(at.ground, look.ground);
    gl.uniform3fv(at.light, look.light);
    const panes = covers.flatMap((pane) => {
      const { x, y, width, height } = pane.getBoundingClientRect();
      return [x, y, width, height].map((length) => length * scale);
    });
    gl.uniform4fv(at["covers[0]"], Object.assign(new Float32Array(8), panes));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  /** Water gathers as the mist does, and what was pushed aside dries up. */
  function sizeOf({ r, born, grow, life }, now) {
    const age = now - born;
    if (age <= 0) return 0;
    return r * Math.min(1, age / grow) ** 0.5 * Math.min(1, Math.max(0, 1 - age / life) * 2.5) ** 0.5;
  }

  function mark(from, to, line, clear, close) {
    if (marks.length >= MOST_MARKS) marks.shift();
    const made = { x: from.x, y: from.y, toX: to.x, toY: to.y, width: line, clear, close, at: performance.now() };
    marks.push(made);
    return made;
  }
  function stand(x, y, r, life) {
    if (water.length >= MOST_WATER) return;
    water.push({ x, y, r, life, grow: 160, seed: between(0, 6.3), born: performance.now() });
  }
  /** Takes the water away that a test picks. What hung there gathers again, elsewhere, once the mist has closed. */
  function take(picks, now) {
    const taken = water.filter((one) => now > one.born && picks(one));
    if (!taken.length) return taken;
    water = water.filter((one) => !taken.includes(one));
    if (taken.some((one) => one.life === Infinity)) hang(now + CLEAR + between(0.4, 1.4) * CLOSE);
    return taken;
  }

  /** Lets a drop go at a place. It holds on, gives way, and grows smaller by the trail and the beads it leaves. */
  function release(x, y, r) {
    if (drops.length >= MOST_DROPS) return;
    const seed = between(0, 6.3);
    drops.push({ x, y, r, seed, speed: 0, wait: between(80, 700), lean: 0, next: y + between(10, 40) });
  }

  function step(now, ms) {
    for (const drop of drops) {
      if ((drop.wait -= ms) > 0) {
        drop.speed *= 0.9;
        continue;
      }
      if (Math.random() < ms / 1300) {
        drop.wait = between(60, 700);
        drop.lean = between(-0.35, 0.35);
        continue;
      }
      drop.speed += (drop.r ** 1.4 * 17 - drop.speed) * Math.min(ms / 380, 1);
      const { x, y } = drop, down = drop.speed * ms / 1000;
      drop.y += down;
      drop.lean *= 1 - Math.min(1, down * 0.05);
      drop.x += down * drop.lean;
      drop.r -= down * 0.0052;
      // The trail is made of pieces a few points long, not of one for each frame.
      if (drop.trail && drop.y - drop.trail.y < 7) Object.assign(drop.trail, { toX: drop.x, toY: drop.y });
      else drop.trail = mark({ x, y }, drop, drop.r * 1.35, 500, 3600);
      if (drop.y > drop.next) {
        const r = drop.r * (0.1 + 0.36 * Math.random() ** 2);
        stand(x + drop.r * between(-0.35, 0.35), y - drop.r * 1.9, r, between(1800, 4000));
        drop.next = drop.y + drop.r * (1 + 9 * Math.random() ** 2);
      }
      // What it meets on its way it takes along.
      const met = take((one) => {
        return one.y > drop.y - drop.r && Math.hypot(one.x - drop.x, one.y - drop.y) < drop.r + one.r * 0.8;
      }, now);
      for (const { r } of met) drop.r = Math.min(10, Math.cbrt(drop.r ** 3 + r ** 3));
    }
    drops = drops.filter((drop) => drop.r > 2 && drop.y < height + 30);
  }

  function tick(now) {
    step(now, Math.min(now - last, 40));
    last = now;
    marks = marks.filter((one) => now - one.at < one.clear + one.close);
    water = water.filter((one) => now - one.born < one.life);
    // The mist closes slowly: while nothing else moves, every fourth frame is enough.
    if (drops.length || now - wiped < 200 || now - drawn > 30) draw(now);
    const changing = water.some((one) => one.life < Infinity || now - one.born < one.grow);
    if (marks.length || drops.length || changing) return (frame = requestAnimationFrame(tick));
    frame = 0;
    rest();
  }
  function wake() {
    if (frame || !sheets || !prepare()) return;
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function wipe(x, y) {
    if (!sheets || still) return;
    const far = hand ? Math.hypot(x - hand.x, y - hand.y) : Infinity;
    if (far < 5) return;
    // A pointer that has only just come in, or comes back in from elsewhere, has not crossed the glass between.
    if (far > 420) {
      hand = { x, y, middle: { x, y }, line: FINGER, wet: 0.5 };
      return;
    }
    // From the middle of one stretch to the middle of the next, bent over the place between, the way has no corners.
    const middle = { x: (hand.x + x) / 2, y: (hand.y + y) / 2 };
    const line = Math.min(FINGER * 1.06, Math.max(FINGER * 0.88, hand.line + between(-1.2, 1.2)));
    const pieces = Math.min(12, Math.ceil(far / 14));
    const bend = (axis, t) => (1 - t) ** 2 * hand.middle[axis] + 2 * t * (1 - t) * hand[axis] + t * t * middle[axis];
    for (let i = 0, from = hand.middle; i < pieces; i++) {
      const to = { x: bend("x", (i + 1) / pieces), y: bend("y", (i + 1) / pieces) };
      mark(from, to, line, CLEAR, CLOSE);
      from = to;
    }
    take((one) => Math.hypot(one.x - x, one.y - y) < line / 2 - 2, performance.now());
    // The water stands along the lower edge, here more of it and there none.
    const wet = Math.min(1, Math.max(0, hand.wet + between(-0.25, 0.25)));
    const side = x > hand.x ? 1 : -1, [overX, overY] = [-(y - hand.y) / far * side, (x - hand.x) / far * side];
    for (let n = far / 13 * wet ** 2 * overY; n > Math.random(); n--) {
      const along = Math.random(), out = line / 2 + between(-2, 3);
      const spot = { x: hand.x + (x - hand.x) * along + overX * out, y: hand.y + (y - hand.y) * along + overY * out };
      stand(spot.x, spot.y, 0.9 + 4.4 * Math.random() ** 2.6, CLEAR + between(0, CLOSE * 0.6));
    }
    hand = { x, y, middle, line, wet };
    wiped = performance.now();
    pushed += far;
    if (pushed > 360) {
      pushed = 0;
      release(x + between(-14, 14), y + line / 2 - 1, between(5.5, 8.5));
    }
    wake();
  }

  function fit() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!sky || !width || !height) return;
    scale = Math.min(devicePixelRatio, 2);
    marks = [];
    water = [];
    drops = [];
    hand = null;
    sheets = breathe();
    for (let i = 0; i < width * height / 28000; i++) hang(-10000);
    if (helpless) return;
    replace(sheet(1, 1));
    paint();
  }
  // It also reports the size the window has from the start, for which everything is drawn already.
  new ResizeObserver(() => {
    if (canvas.clientWidth !== width || canvas.clientHeight !== height) fit();
  }).observe(canvas.parentElement);
  // The panes move with the page, and the glass does not.
  if (covers.length) addEventListener("scroll", wake, { capture: true, passive: true });

  return {
    /** The sky behind the glass, small, and how the glass before it looks: the colour of the mist, how much light comes
     *  through it, the colour of the ground that the drops show, and of the light that gathers in them. */
    show(picture, glass) {
      sky = picture;
      look = glass;
      fit();
    },
    wipe,
    lift: () => (hand = null),
    /** From now on nothing moves it, or everything may again. What is on its way comes to rest. */
    hold: (on) => (still = on),
    /** A few drops give way by themselves. */
    drip(count) {
      if (still || !sheets) return;
      for (let i = 0; i < count; i++) {
        release(between(0.06, 0.94) * width, between(0.04, 0.4) * height, between(5.5, 8));
      }
      wake();
    },
  };
};
/** The mist on that glass, before a deep sky and before a pale one. */
window.MISTED = {
  dark: { mist: "rgb(22 24 66 / 50%)", shine: 0.34, ground: [0.02, 0.03, 0.12], light: [0.6, 0.68, 1] },
  light: { mist: "rgb(246 248 255 / 54%)", shine: 0.1, ground: [0.1, 0.17, 0.42], light: [1, 1, 1] },
};
