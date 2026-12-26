// A copy button names the element whose text it copies, and says so for a moment afterwards. The buttons start out
// hidden, so a page without scripts shows none that would do nothing.
for (const button of document.querySelectorAll("[data-copy]")) {
  const label = button.textContent;
  button.hidden = false;
  button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
    button.textContent = button.dataset.done;
    setTimeout(() => (button.textContent = label), 1600);
  });
}

// The errands to hand over take turns. The copy button takes whichever is showing.
const ask = document.querySelector("[data-more]");
if (ask && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const lines = [ask.textContent.trim(), ...JSON.parse(ask.dataset.more)];
  let shown = 0;
  const turn = async () => {
    if (ask.parentElement.matches(":hover, :focus-within")) return;
    const away = { opacity: 0, transform: "translateY(-14px)" };
    await ask.animate([{}, away], { duration: 260, easing: "ease-in" }).finished;
    ask.textContent = lines[shown = (shown + 1) % lines.length];
    ask.animate([{ opacity: 0, transform: "translateY(14px)" }, {}], { duration: 420, easing: "ease-out" });
  };
  setInterval(turn, 4200);
}

// Following a link to the other language is a choice, kept for the next visit (see language.js).
for (const link of document.querySelectorAll("[data-language]")) {
  link.addEventListener("click", () => localStorage.setItem("language", link.dataset.language));
}

// Where motion is welcome, the first picture gives way to a short film of the same window, in the same theme. The
// picture stays underneath: it is what a page without scripts shows, and anyone who has asked for less motion.
const film = document.querySelector("[data-film]");
const dark = matchMedia("(prefers-color-scheme: dark)");
if (film && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const video = Object.assign(document.createElement("video"), {
    muted: true,
    loop: true,
    playsInline: true,
    autoplay: true,
  });
  const load = () => (video.src = `${film.dataset.film}-${dark.matches ? "dark" : "light"}.mp4`);
  video.setAttribute("aria-hidden", "true");
  video.addEventListener("playing", () => film.classList.add("playing"));
  dark.addEventListener("change", load);
  load();
  film.append(video);
}

// The film shows one large play button until it starts, and its own controls from then on.
const play = document.querySelector(".play");
if (play) {
  const feature = play.previousElementSibling;
  feature.controls = false;
  play.hidden = false;
  play.addEventListener("click", () => feature.play());
  feature.addEventListener("play", () => {
    play.hidden = true;
    feature.controls = true;
  }, { once: true });
}

// Liquid glass: the bar and the buttons that lie on a picture bend what is behind their rims, as thick glass does.
// Only Chromium can bend a backdrop, with an SVG filter; other browsers keep the frosted glass of the style sheet.
// The bending is baked into a small picture once for each size, so that scrolling runs no script.
// After https://github.com/shuding/liquid-glass and https://github.com/archisvaze/liquid-glass (both MIT).
if (navigator.userAgentData?.brands.some(({ brand }) => brand === "Chromium")) {
  const svg = (name, attributes, ...children) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
  };
  /** A picture whose red and green say how far each point looks sideways and up or down: grey is straight ahead. */
  const bend = (width, height, rim) => {
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const pen = canvas.getContext("2d");
    const picture = pen.createImageData(width, height);
    const radius = height / 2;
    for (let y = 0, at = 0; y < height; y++) {
      for (let x = 0; x < width; x++, at += 4) {
        // Every piece is a capsule: its nearest rim lies straight out from the line through its middle.
        const px = x + 0.5, dy = y + 0.5 - radius;
        const dx = px - Math.min(Math.max(px, radius), width - radius);
        const out = Math.hypot(dx, dy) || 1;
        const pull = Math.min(Math.max(1 - (radius - out) / rim, 0), 1) ** 2.4;
        picture.data[at] = 127.5 - 127.5 * pull * dx / out;
        picture.data[at + 1] = 127.5 - 127.5 * pull * dy / out;
        picture.data[at + 3] = 255;
      }
    }
    pen.putImageData(picture, 0, 0);
    return canvas.toDataURL();
  };
  const filters = svg("svg", { width: 0, height: 0, "aria-hidden": true, style: "position:absolute" });
  document.body.append(filters);
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const width = target.offsetWidth, height = target.offsetHeight;
      if (!width) continue;
      const id = `lens-${width}-${height}`;
      if (!document.getElementById(id)) {
        const whole = { x: 0, y: 0, width, height }, rim = height * 0.42;
        filters.append(svg(
          "filter",
          { id, ...whole, filterUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB" },
          svg("feImage", { ...whole, href: bend(width, height, rim), preserveAspectRatio: "none", result: "bend" }),
          svg("feDisplacementMap", {
            in: "SourceGraphic",
            in2: "bend",
            scale: height * 1.1,
            xChannelSelector: "R",
            yChannelSelector: "G",
          }),
        ));
      }
      target.style.setProperty("--lens", `url(#${id})`);
      target.classList.add("lens");
    }
  });
  for (const piece of document.querySelectorAll(".top, .pill.big, .ask .pill, .play")) sizes.observe(piece);
}

// Over the night the bar at the top is dark glass, whichever theme the page is in.
const bar = document.querySelector(".top");
new IntersectionObserver(([{ isIntersecting }]) => bar.classList.toggle("late", isIntersecting), {
  rootMargin: "0px 0px -100%",
}).observe(document.querySelector(".hours"));

// The window that can be wiped. It is the start page's own (dew.js), with the sky and the time of the visitor's hour.
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const pane = document.querySelector("[data-sky]");
if (pane) {
  const picture = pane.querySelector("img"), clock = pane.querySelector("time");
  const dew = createDew(pane.querySelector("canvas"), { still: calm });
  const setClock = () => {
    const now = new Date(), hour = now.getHours();
    const part = hour < 5 ? "night" : hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
    clock.textContent = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    return part;
  };
  const wiping = ({ clientX, clientY }) => {
    const { left, top } = pane.getBoundingClientRect();
    dew.wipe(clientX - left, clientY - top);
  };
  // Nothing is made before the window comes near.
  new IntersectionObserver(async ([{ isIntersecting }], observer) => {
    if (!isIntersecting) return;
    observer.disconnect();
    setInterval(setClock, 20000);
    const part = setClock(), small = new Image();
    small.src = SMALL_SKIES[`${part}-dark`];
    // The large one may come only on the second try, from beside the page (media.js).
    const come = new Promise((ok) => picture.addEventListener("load", ok, { once: true }));
    picture.src = `${pane.dataset.sky}${part}.webp`;
    await Promise.all([come, small.decode()]);
    dew.show(small, { mist: "rgb(22 24 66 / 50%)", shine: 0.34, ground: [0.02, 0.03, 0.12], light: [0.6, 0.68, 1] });
    dew.drip(3);
    pane.addEventListener("pointermove", wiping);
    pane.addEventListener("pointerleave", dew.lift);
  }, { rootMargin: "300px" }).observe(pane);
}
