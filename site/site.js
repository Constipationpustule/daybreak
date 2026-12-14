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
