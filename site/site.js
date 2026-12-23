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
