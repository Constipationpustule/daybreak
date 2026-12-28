// Page -> indented text tree with element refs, across same-process and cross-process frames.
const INTERACTIVE = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "switch",
  "slider",
  "spinbutton",
  "treeitem",
  "Iframe",
  "IframePresentational",
]);
const NAMES = {
  RootWebArea: "root",
  StaticText: "text",
  generic: "container",
  none: "container",
  GenericContainer: "container",
  Iframe: "iframe",
  IframePresentational: "iframe",
  LabelText: "label",
  LayoutTable: "table",
  LayoutTableRow: "row",
  LayoutTableCell: "cell",
  SvgRoot: "svg_root",
  Canvas: "canvas",
};
const SKIP = new Set(["InlineTextBox", "ListMarker", "LineBreak"]);
/** What the browser tells of every node besides. Left unread, it costs nothing. */
const UNUSED = {
  layout: new Set(["nodeType", "nodeValue", "parentIndex", "stackingContexts", "styles", "text", "textBoxes"]),
  tree: new Set(["chromeRole", "description", "frameId", "ignoredReasons", "relatedNodes", "sources", "type"]),
};
const val = (x) => x?.value;

// What a line and those under it say is compared without spaces: a name joins its parts with some, a page often not.
const bare = (text) => text.replace(/[\s\p{Cf}]+/gu, "");
/** All that rendered nodes say, in order: a name stands for everything below it. */
const said = (nodes) => nodes.map((n) => n.name ? bare(n.name) : said(n.kids)).join("");
/** Whether nodes are nothing but words. */
const words = (nodes) =>
  nodes.every((n) => n.type === "text" || (n.type === "container" && !n.name && !n.ref && words(n.kids)));

/** An address as the page at `from` could write it: from the root of its own site, or only a place in the page. */
function shorter(url, from) {
  const page = URL.parse(from);
  if (url.origin !== page?.origin || url.origin === "null") return url.href;
  const path = url.pathname + url.search;
  return url.hash && path === page.pathname + page.search ? url.hash : path + url.hash;
}

export class Snapshotter {
  constructor(cdp) {
    this.cdp = cdp;
    this.sessions = new Map();
    this.children = new Map();
    cdp.listeners.add(({ method, params, sessionId }) => {
      if (method === "Target.attachedToTarget" && params.targetInfo.type === "iframe") {
        const { sessionId: sid, targetInfo } = params;
        this.children.set(targetInfo.targetId, { sid, parent: sessionId });
        cdp.send("Target.setAutoAttach", {
          autoAttach: true,
          waitForDebuggerOnStart: false,
          flatten: true,
          filter: [{ type: "iframe" }],
        }, sid).catch(() => {});
      }
      if (method === "Target.detachedFromTarget") {
        for (const [k, v] of this.children) if (v.sid === params.sessionId) this.children.delete(k);
      }
    });
  }
  async session(targetId) {
    let sid = this.sessions.get(targetId);
    if (sid) return sid;
    ({ sessionId: sid } = await this.cdp.send("Target.attachToTarget", { targetId, flatten: true }));
    this.sessions.set(targetId, sid);
    // Resolves after the already-present cross-process frames are attached.
    await this.cdp.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
      filter: [{ type: "iframe" }],
    }, sid);
    for (const { sid: c } of [...this.children.values()]) {
      await this.cdp.send("Runtime.evaluate", { expression: "1" }, c).catch(() => {});
    }
    return sid;
  }

  async capture(
    targetId,
    {
      scope = "full_page",
      root,
      includeActionMarks = true,
      includeStableLocator = true,
      interactiveOnly = false,
      maxResultLength = 0,
    } = {},
  ) {
    const sid = await this.session(targetId);
    const mine = new Map([[sid, targetId]]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [id, c] of this.children) {
        if (!mine.has(c.sid) && mine.has(c.parent)) {
          mine.set(c.sid, id);
          grew = true;
        }
      }
    }
    const docs = new Map(); // frameId -> { ax, layout, sid }
    await Promise.all([...mine].map(async ([s]) => {
      try {
        await this.#target(s, docs);
      } catch (e) {
        if (s === sid) throw e;
      }
    }));
    // Which <iframe> element hosts which frame; keyed per target because node ids repeat across processes.
    const owners = new Map();
    const own = async (frameId, s) => {
      try {
        const { backendNodeId } = await this.cdp.send("DOM.getFrameOwner", { frameId }, s);
        owners.set(`${s}:${backendNodeId}`, frameId);
      } catch {}
    };
    await Promise.all([...docs].map(([f, d]) => (f === mine.get(d.sid) ? null : own(f, d.sid))));
    await Promise.all([...this.children].map(([f, c]) => (mine.has(c.parent) ? own(f, c.parent) : null)));
    const vp = await this.cdp.send("Page.getLayoutMetrics", {}, sid);
    const { clientWidth: W, clientHeight: H } = vp.cssLayoutViewport;
    // DOMSnapshot reports physical pixels.
    const dpr = vp.layoutViewport.clientWidth / W || 1;
    for (const d of docs.values()) {
      d.scrollX /= dpr;
      d.scrollY /= dpr;
      for (const e of d.info.values()) if (e.rect) e.rect = e.rect.map((v) => v / dpr);
    }
    const viewport = scope === "only_within_viewport" ? { x: 0, y: 0, r: W, b: H } : null;

    const refs = [];
    const lines = [];
    let next = 1;
    const ctx = {
      docs,
      owners,
      includeActionMarks,
      includeStableLocator,
      interactiveOnly,
      rootFrame: targetId,
      ref: () => next++,
    };
    let tree;
    if (scope === "subtree") {
      const hits = [...docs.entries()].filter(([, d]) => d.byBackend.has(root));
      if (!hits.length) throw new Error(`Snapshot root not found: ${root}`);
      if (hits.length > 1) throw new Error(`Snapshot root is ambiguous across frames: ${root}`);
      const [frameId, d] = hits[0];
      tree = this.#node(d.byBackend.get(root), d, frameId, { x: 0, y: 0 }, null, ctx, true);
    } else {
      const d = docs.get(targetId);
      if (!d) throw new Error("main frame unavailable");
      tree = this.#node(d.rootNode, d, targetId, { x: -d.scrollX, y: -d.scrollY }, viewport, ctx, true);
    }
    const render = (ns, depth) => {
      for (const t of ns) {
        lines.push(" ".repeat(depth) + t.text);
        if (t.ref) refs.push(t.ref);
        render(t.kids, depth + 1);
      }
    };
    render(tree, 0);
    let content = lines.join("\n") + "\n";
    if (maxResultLength > 0) content = content.slice(0, maxResultLength);
    // The SDK checks that each locator it offers fits one element, and needs the same accessibility nodes for that.
    return { content, refs, nodesOf: (frameId = targetId) => docs.get(frameId)?.nodes };
  }

  /** Collect accessibility and layout data for every frame one CDP target hosts. */
  async #target(sid, docs) {
    const [{ frameTree }] = await Promise.all([
      this.cdp.send("Page.getFrameTree", {}, sid),
      this.cdp.send("DOM.enable", {}, sid),
    ]);
    const frames = [];
    const walk = (t) => {
      frames.push(t.frame.id);
      (t.childFrames || []).forEach(walk);
    };
    walk(frameTree);
    // Asked together: the page works on the next answer while the last one is on its way and being read.
    const layout = this.cdp.send("DOMSnapshot.captureSnapshot", { computedStyles: [] }, sid, {
      without: UNUSED.layout,
    });
    const trees = frames.map((frameId) =>
      this.cdp.send("Accessibility.getFullAXTree", { frameId }, sid, { without: UNUSED.tree }).catch(() => ({
        nodes: [],
      }))
    );
    const snap = await layout;
    const str = (i) => (i >= 0 ? snap.strings[i] : "");
    await Promise.all(frames.map(async (frameId, i) => {
      const doc = snap.documents.find((d) => str(d.frameId) === frameId);
      if (!doc) return; // hosted by another target
      const { nodes } = await trees[i];
      if (!nodes.length) return;
      const n = doc.nodes;
      const info = new Map();
      const rect = new Map();
      doc.layout.nodeIndex.forEach((ni, k) => {
        const b = doc.layout.bounds[k];
        if (!rect.has(ni) || (b[2] && b[3])) rect.set(ni, b);
      });
      const click = new Set(n.isClickable?.index || []);
      n.backendNodeId.forEach((b, i) => {
        const raw = n.attributes[i] || [];
        const attrs = {};
        for (let k = 0; k < raw.length; k += 2) attrs[str(raw[k])] = str(raw[k + 1]);
        info.set(b, { i, tag: str(n.nodeName[i]).toLowerCase(), attrs, rect: rect.get(i), clickable: click.has(i) });
      });
      const byId = new Map(nodes.map((x) => [x.nodeId, x]));
      const byBackend = new Map();
      for (const x of nodes) {
        if (x.backendDOMNodeId && !SKIP.has(val(x.role)) && (!byBackend.has(x.backendDOMNodeId) || !x.ignored)) {
          byBackend.set(x.backendDOMNodeId, x);
        }
      }
      docs.set(frameId, {
        sid,
        nodes,
        byId,
        byBackend,
        info,
        rootNode: nodes.find((x) => !x.parentId) || nodes[0],
        baseUrl: str(doc.baseURL),
        url: str(doc.documentURL),
        scrollX: doc.scrollOffsetX || 0,
        scrollY: doc.scrollOffsetY || 0,
      });
    }));
  }

  /**
   * Returns zero or more rendered nodes ({ type, name, text, kids, ref }) for one accessibility node. What has no place
   * of its own on the page, such as a sign drawn before a heading, is in view when what it belongs to is (`inView`).
   */
  #node(x, d, frameId, off, vp, ctx, inView) {
    if (!x) return [];
    const role = val(x.role) || "none";
    if (SKIP.has(role)) return [];
    const el = d.info.get(x.backendDOMNodeId);
    const box = el?.rect && { x: el.rect[0] + off.x, y: el.rect[1] + off.y, w: el.rect[2], h: el.rect[3] };
    const isFrame = role === "Iframe" || role === "IframePresentational" || el?.tag === "iframe";
    const isRoot = role === "RootWebArea";
    const visible = !vp || isRoot ||
      (box ? box.x < vp.r && box.x + box.w > vp.x && box.y < vp.b && box.y + box.h > vp.y : inView);
    // A wrapper can be off-screen while an absolutely positioned child is not, so children are always tested themselves.
    let kids;
    if (isFrame) {
      kids = [];
      if (visible && box) {
        const childId = ctx.owners.get(`${d.sid}:${x.backendDOMNodeId}`);
        const cd = childId && ctx.docs.get(childId);
        if (cd) {
          const inner = vp &&
            {
              x: Math.max(vp.x, box.x),
              y: Math.max(vp.y, box.y),
              r: Math.min(vp.r, box.x + box.w),
              b: Math.min(vp.b, box.y + box.h),
            };
          const sub = this.#node(
            cd.rootNode,
            cd,
            childId,
            { x: box.x - cd.scrollX, y: box.y - cd.scrollY },
            inner,
            ctx,
            true,
          );
          kids = sub;
        }
      }
    } else kids = (x.childIds || []).flatMap((id) => this.#node(d.byId.get(id), d, frameId, off, vp, ctx, visible));

    if (x.ignored && !isFrame) return kids;
    if (!visible && !kids.length) return [];
    const type = NAMES[role] || role;
    const name = String(val(x.name) ?? "").replace(/\s+/g, " ").trim();
    const prop = Object.fromEntries((x.properties || []).map((p) => [p.name, val(p.value)]));
    const acts = !isRoot && x.backendDOMNodeId &&
      (INTERACTIVE.has(role) || isFrame || prop.focusable || prop.editable ||
        (el?.clickable && el.tag !== "body" && el.tag !== "html"));
    if (role === "StaticText") {
      return visible && bare(name) && !ctx.interactiveOnly
        ? [{ type: "text", name, text: JSON.stringify(name), kids: [] }]
        : [];
    }
    if (type === "container" && !name && !acts) return kids.length > 1 ? [{ type, text: type, kids }] : kids;
    if (ctx.interactiveOnly && !acts && !isRoot) return kids;
    if (type === "listitem" && !name && !acts && kids.length === 1 && !words(kids)) return kids;

    let shown = isRoot ? "" : name;
    let content = "";
    const value = String(val(x.value) ?? "").slice(0, 200);
    const told = ["", bare(shown), bare(value)];
    // The browser builds a field out of boxes of its own, which say what the field's line says.
    if (el?.tag === "input" || el?.tag === "textarea") {
      kids = kids.filter((k) => k.type !== "container" || !told.includes(said([k])));
    }
    // Say everything once: `button "Save"` needs no line for its only text, and a row no name made of its cells' texts.
    if (words(kids) && told.includes(said(kids))) kids = [];
    else if (shown && !acts && said(kids) === bare(name)) shown = "";
    if (!shown && !isRoot && kids.length === 1 && kids[0].type === "text") {
      content = kids[0].name;
      kids = [];
    }
    let text = isFrame ? "iframe" : type;
    if (shown) text += " " + JSON.stringify(shown);
    else if (content) text += ": " + JSON.stringify(content);
    if (value && value !== name) text += ` value=${JSON.stringify(value)}`;
    for (const k of ["checked", "expanded", "selected", "disabled", "pressed"]) {
      if (prop[k] !== undefined && prop[k] !== false && prop[k] !== "false") {
        text += prop[k] === true || prop[k] === "true" ? ` ${k}` : ` ${k}=${prop[k]}`;
      }
    }
    let ref;
    if (acts && visible) {
      const refId = ctx.ref();
      ref = {
        refId,
        backendNodeId: x.backendDOMNodeId,
        role: isFrame ? "iframe" : role,
        name,
        ...(frameId !== ctx.rootFrame && { frameId }),
      };
      const href = el?.attrs.href;
      const meta = [`ref=${refId}`];
      if (ctx.includeStableLocator && !isFrame) {
        const id = el?.attrs.id;
        const loc = id && /^[A-Za-z][\w-]*$/.test(id)
          ? `css:#${id}`
          : href && !/^(javascript:|#)/.test(href)
          ? `href:${href}`
          : name && INTERACTIVE.has(role) && !/["\\\]]/.test(name) && name.length < 80
          ? `role:${role}[name="${name}"]`
          : null;
        if (loc) {
          ref.loc = loc;
          meta.push(`loc=${loc}`);
        }
      }
      const url = href && !/^(javascript:|#$)/.test(href) && URL.parse(href, d.baseUrl || d.url);
      if (url) {
        const address = shorter(url, d.url);
        // A locator that is the address says it already.
        if (![`href:${address}`, `href:${url.href}`].includes(ref.loc)) meta.push(`url=${address.slice(0, 300)}`);
      }
      if (ctx.includeActionMarks) text += ` [${meta.join(", ")}]`;
    }
    if (isRoot && ctx.includeActionMarks && d.url) text += ` [url=${d.url.slice(0, 300)}]`;
    return [{ type, name: shown || content, text, kids, ref }];
  }
}
