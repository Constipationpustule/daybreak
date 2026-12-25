// The Desk menu: every Desk at a glance, by the button the pointer rests on: under one in the toolbar, beside one in the
// sidebar, whose tabs stay in sight. It lives in a view of its own, no larger than itself, so the page beside it stays
// live and keeps the keyboard. When a Desk out of sight needs the user it opens by itself for a moment, showing only
// that.
const { createGlass } = require("./glass.cjs");

const DWELL = 160, LINGER = 260, CALL = 7000, LEAVE = 140;
const WIDTH = 332, GAP = 6, RADIUS = 20;
/** Room around the menu, inside its view, for its shadow. Towards the button there is only the gap, so that what stands
 *  there stays clickable. */
const EDGE = 44;

/** `view` holds the menu's page. `opened(on)` tells that it came or went; `tell(menu)` sends the page what to show. */
function createDeskMenu({ win, view, opened, tell }) {
  const glass = createGlass(win.contentView, view);
  let mode = null, anchor, height = 0, timer, leaving;
  const after = (ms, next) => {
    clearTimeout(timer);
    timer = setTimeout(next, ms);
  };
  const beside = () => anchor.x < win.getContentSize()[0] / 2;
  const top = () => beside() ? anchor.y : anchor.y + anchor.height + GAP;
  const room = () => win.getContentSize()[1] - top() - 12;

  function place() {
    if (!mode || !height) return;
    const [w] = win.getContentSize();
    const right = anchor.x + anchor.width;
    const x = beside() ? right + 3 * GAP : right - WIDTH;
    const area = {
      x: Math.round(Math.max(8, Math.min(w - WIDTH - 8, x))),
      y: Math.round(top()),
      width: WIDTH,
      height: Math.min(height, room()),
      radius: RADIUS,
    };
    const before = beside() ? GAP : EDGE;
    view.setBounds({
      x: area.x - before,
      y: area.y - GAP,
      width: before + area.width + EDGE,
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
  const update = () => tell({ mode, room: mode ? room() : 0, beside: !!mode && beside() });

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
