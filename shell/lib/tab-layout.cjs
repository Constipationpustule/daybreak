// The shell and native web views must leave the same space for tabs, including at the smallest window size.
const MIN_WIDTH = 184, MAX_WIDTH = 360;
/** With the tabs at the side the page is a card, and this much of the window shows around its other sides. */
const GUTTER = 6;
const validTabWidth = (width) => Number.isInteger(width) && width >= MIN_WIDTH && width <= MAX_WIDTH;
function tabLayout({ verticalTabs, collapsedTabs, tabWidth }, width, withBookmarks = false) {
  if (!verticalTabs) return { left: 0, top: 84, gutter: 0 };
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width - 600));
  return {
    left: collapsedTabs ? 56 : Math.min(max, tabWidth),
    toolbar: 46,
    top: withBookmarks ? 81 : 46,
    gutter: GUTTER,
    collapsed: collapsedTabs,
    min: MIN_WIDTH,
    max,
  };
}

// Native views are relatively expensive to resize. Selecting another tab rarely changes its viewport.
function fitPage(tab, bounds, radius) {
  const last = tab.bounds;
  if (
    !last || last.x !== bounds.x || last.y !== bounds.y ||
    last.width !== bounds.width || last.height !== bounds.height
  ) {
    tab.view.setBounds(bounds);
    tab.bounds = bounds;
  }
  if (tab.radius !== radius) {
    tab.view.setBorderRadius(radius);
    tab.radius = radius;
  }
}

module.exports = { tabLayout, validTabWidth, fitPage };
