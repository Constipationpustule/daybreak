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
