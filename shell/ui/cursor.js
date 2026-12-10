const me = document.getElementById("me");
const label = document.getElementById("label");
let up;
browser.on("cursor", (m) => {
  document.documentElement.classList.toggle("still", !!m.still);
  if ("moving" in m) me.classList.toggle("moving", !!m.moving);
  const text = "label" in m ? m.label || "Agent" : null;
  if (text && text !== label.textContent) {
    label.textContent = text;
    label.classList.remove("swap");
    void label.offsetWidth;
    label.classList.add("swap");
  }
  if (m.press) {
    me.classList.remove("click");
    me.classList.add("down");
    void me.offsetWidth;
    me.classList.add("click");
    clearTimeout(up);
    up = setTimeout(() => me.classList.remove("down"), 110);
  }
});
