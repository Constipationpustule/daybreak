// The glass under what floats over a web page. Each floating piece is a page of ours in a view of its own, and a page
// cannot blur what lies in another view; a bare view set right beneath it can, live, whatever the web page does.
const { View } = require("electron");

const BLUR = 26;

function createGlass(parent, top) {
  const pane = new View();
  pane.setBackgroundBlur(BLUR);
  pane.setVisible(false);
  return {
    /** Brings the piece to the front with its glass directly under it. */
    raise() {
      parent.addChildView(pane);
      parent.addChildView(top);
    },
    /** `area` is where the piece stands in the window, { x, y, width, height, radius }, or nothing when it is gone. */
    set(area) {
      if (area) {
        pane.setBounds({ x: area.x, y: area.y, width: area.width, height: area.height });
        pane.setBorderRadius(area.radius);
      }
      pane.setVisible(!!area);
    },
  };
}

module.exports = { createGlass };
