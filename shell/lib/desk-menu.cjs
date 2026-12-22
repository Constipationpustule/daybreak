// The Desk menu: every Desk at a glance, under the pointer resting on the Desk button. It lives in a view of its own, no
// larger than itself, so the page beside it stays live and keeps the keyboard. When a Desk out of sight needs the user
// it opens by itself for a moment, showing only that.
const { createGlass } = require("./glass.cjs");

const DWELL = 160, LINGER = 260, CALL = 7000, LEAVE = 140;
const WIDTH = 332, GAP = 6, RADIUS = 20;
/** Room around the menu, inside its view, for its shadow. Above it there is only the gap: the button stays clickable. */
const EDGE = 44;

/** `view` holds the menu's page. `opened(on)` tells that it came or went; `tell(menu)` sends the page what to show. */
function createDeskMenu({ win, view, opened, tell }) {
  const glass = createGlass(win.contentView, view);
  let mode = null, anchor, height = 0, timer, leaving;
  const after = (ms, next) => {
    clearTimeout(timer);
    timer = setTimeout(next, ms);
  };
  const top = () => anchor.y + anchor.height + GAP;
  const room = () => win.getContentSize()[1] - top() - 12;

  function place() {
    if (!mode || !height) return;
    const [w] = win.getContentSize();
    // Under a button at the right end of the window the menu ends with it; under one in the sidebar it starts with it.
    const x = anchor.x < w / 2 ? anchor.x : anchor.x + anchor.width - WIDTH;
    const area = {
      x: Math.round(Math.max(8, Math.min(w - WIDTH - 8, x))),
      y: Math.round(top()),
      width: WIDTH,
      height: Math.min(height, room()),
      radius: RADIUS,
    };
    view.setBounds({
      x: area.x - EDGE,
      y: area.y - GAP,
      width: area.width + 2 * EDGE,
      height: area.height + GAP + EDGE,
    });
    glass.set(area);
  }
  function open(next) {
    clearTimeout(timer);
    clearTimeout(leaving);
    if (mode === next) return;
    mode = next;
    height = 0;
    glass.raise();
    view.setVisible(true);
    opened(true);
    update();
  }
  function close() {
    clearTimeout(timer);
    if (!mode) return;
    mode = null;
    glass.set(null);
    update();
    // The page plays the menu out before its view is switched off.
    leaving = setTimeout(() => win.isDestroyed() || view.setVisible(false), LEAVE);
    opened(false);
  }
  const update = () => tell({ mode, room: mode ? room() : 0 });

  return {
    isOpen: () => !!mode,
    close,
    update,
    raise: glass.raise,
    /** The pointer came to the button (where it stands) or left it. */
    hover(at) {
      if (!at) return after(LINGER, close);
      anchor = at;
      if (mode === "all") clearTimeout(timer);
      else after(DWELL, () => open("all"));
    },
    /** The pointer came into the menu itself, or left it. */
    inside(on) {
      if (on) clearTimeout(timer);
      else after(LINGER, close);
    },
    /** Opened from the keyboard: the menu takes it, and stays. */
    focus(at) {
      anchor = at;
      open("all");
      view.webContents.focus();
    },
    /** A Desk out of sight has begun to wait for the user. */
    call(at) {
      if (mode) return;
      anchor = at;
      open("call");
      after(CALL, close);
    },
    size(tall) {
      height = tall;
      place();
    },
  };
}

module.exports = { createDeskMenu };
