const dynamicNames = ["name", "description", "date", "time"];
const purposes = ["qtickets", "post", "story", "site", "important"];
function purpose(frame) {
  const values = Object.values(frame.variantProperties || {}).concat(frame.name.split("=").pop());
  return values.map((v) => String(v).trim().toLowerCase()).find((v) => purposes.includes(v));
}
const px = (value) => Math.round(value * 1e3) / 1e3 + "px";
function color(paint) {
  const c = paint.color;
  return "rgba(" + [c.r, c.g, c.b].map((n) => Math.round(n * 255)).concat(paint.opacity === void 0 ? 1 : paint.opacity).join(",") + ")";
}
function rect(node, frame) {
  const n = node.absoluteBoundingBox, f = frame.absoluteBoundingBox;
  return { x: n.x - f.x, y: n.y - f.y, w: n.width, h: n.height };
}
function textInfo(n, frame) {
  if (n.fontName === figma.mixed || n.fontSize === figma.mixed) throw Error("\u0420\u0430\u0437\u0434\u0435\u043B\u0438\u0442\u0435 \u0441\u0442\u0438\u043B\u0438 \u0432 \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u043E\u043C \u0441\u043B\u043E\u0435 \xAB" + n.name + "\xBB.");
  const r = rect(n, frame), font = n.fontName, line = n.lineHeight, size = n.fontSize;
  const axes = font.variationSettings || {};
  const weight = axes.wght || n.fontWeight || 400;
  const solid = Array.isArray(n.fills) && n.fills.find((p) => p.visible !== false && p.type === "SOLID");
  const stroke = Array.isArray(n.strokes) && n.strokes.find((p) => p.visible !== false && p.type === "SOLID");
  const css = {
    "font-family": JSON.stringify(font.family) + ",sans-serif",
    "font-size": px(size),
    "font-weight": weight,
    "line-height": line.unit === "PIXELS" ? px(line.value) : line.unit === "PERCENT" ? line.value + "%" : "normal",
    "text-align": n.textAlignHorizontal.toLowerCase(),
    color: solid ? color(solid) : "transparent",
    "white-space": "pre-wrap",
    "overflow-wrap": "anywhere",
    "margin": "0",
    "text-transform": { UPPER: "uppercase", LOWER: "lowercase", TITLE: "capitalize" }[n.textCase] || "none"
  };
  if (n.leadingTrim === "CAP_HEIGHT") {
    css["text-box-trim"] = "trim-both";
    css["text-box-edge"] = "cap alphabetic";
  }
  if (n.letterSpacing && n.letterSpacing.unit === "PIXELS") css["letter-spacing"] = px(n.letterSpacing.value);
  if (n.letterSpacing && n.letterSpacing.unit === "PERCENT") css["letter-spacing"] = n.letterSpacing.value / 100 + "em";
  if (Object.keys(axes).length) css["font-variation-settings"] = Object.entries(axes).map(([k, v]) => "'" + k + "' " + v).join(",");
  let outline;
  if (stroke && n.strokeWeight) {
    if (n.strokeAlign === "OUTSIDE" && !solid) {
      outline = { color: color(stroke), radius: n.strokeWeight };
      css.color = color(stroke);
    } else {
      css["-webkit-text-stroke"] = px(n.strokeWeight) + " " + color(stroke);
      css["paint-order"] = "stroke fill";
    }
  }
  return { field: n.name.trim().toLowerCase(), layer: n.name, value: n.characters, css, outline, rect: r };
}
function groupInfo(parent, frame, nodes) {
  var _a;
  const r = rect(parent, frame), container = parent.parent;
  const bottom = ((_a = parent.constraints) == null ? void 0 : _a.vertical) === "MAX" || (container == null ? void 0 : container.layoutMode) === "HORIZONTAL" && container.counterAxisAlignItems === "MAX" || (container == null ? void 0 : container.layoutMode) === "VERTICAL" && container.primaryAxisAlignItems === "MAX";
  const alignment = { MIN: "flex-start", MAX: "flex-end", CENTER: "center", SPACE_BETWEEN: "space-between" };
  const css = {
    position: "absolute",
    display: "flex",
    "flex-direction": parent.layoutMode === "VERTICAL" ? "column" : "row",
    left: px(r.x),
    width: px(r.w),
    gap: px(parent.itemSpacing || 0),
    "box-sizing": "border-box",
    "align-items": alignment[parent.counterAxisAlignItems] || "flex-start",
    "justify-content": alignment[parent.primaryAxisAlignItems] || "flex-start",
    padding: [parent.paddingTop, parent.paddingRight, parent.paddingBottom, parent.paddingLeft].map(px).join(" ")
  };
  if (bottom) css.bottom = px(frame.height - r.y - r.h);
  else css.top = px(r.y);
  if (parent.layoutSizingVertical === "FIXED") css.height = px(r.h);
  return { css, fields: parent.children.filter((c) => nodes.includes(c)).map((c) => c.name.trim().toLowerCase()) };
}
async function exportFrame(frame) {
  const nodes = [];
  function collect(parent) {
    for (const n of parent.children || []) {
      if (n.visible === false) continue;
      if (n.type === "TEXT" && dynamicNames.includes(n.name.trim().toLowerCase())) nodes.push(n);
      else if ("children" in n) collect(n);
    }
  }
  collect(frame);
  const fields = nodes.map((n) => textInfo(n, frame));
  if (new Set(fields.map((f) => f.field)).size !== fields.length) throw Error("\u0412\u043E \u0444\u0440\u0435\u0439\u043C\u0435 \xAB" + frame.name + "\xBB \u043F\u043E\u0432\u0442\u043E\u0440\u044F\u0435\u0442\u0441\u044F \u0438\u043C\u044F \u0442\u0435\u043A\u0441\u0442\u043E\u0432\u043E\u0433\u043E \u043F\u043E\u043B\u044F.");
  const groups = [];
  for (const p of new Set(nodes.map((n) => n.parent))) {
    const children = p.children.filter((n) => n.visible);
    if (["VERTICAL", "HORIZONTAL"].includes(p.layoutMode) && children.length > 1 && children.every((n) => nodes.includes(n) && n.layoutPositioning !== "ABSOLUTE")) {
      groups.push(groupInfo(p, frame, children));
    }
  }
  const width = Math.round(frame.width), height = Math.round(frame.height);
  const name = frame.name.trim() || "poster";
  const svg = await frame.exportAsync({ format: "SVG_STRING", svgIdAttribute: true, svgOutlineText: false, useAbsoluteBounds: true });
  return { name, width, height, fields, groups, svg };
}
figma.skipInvisibleInstanceChildren = false;
figma.showUI(__html__, { width: 430, height: 365 });
figma.ui.onmessage = async (msg) => {
  if (msg.type !== "export") return;
  try {
    const frames = [];
    for (const n of figma.currentPage.selection) {
      if (n.type === "COMPONENT_SET") frames.push(...n.children);
      else frames.push(n);
    }
    if (!frames.length || frames.some((n) => !["FRAME", "COMPONENT", "INSTANCE"].includes(n.type))) throw Error("\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0444\u0440\u0435\u0439\u043C, \u043A\u043E\u043C\u043F\u043E\u043D\u0435\u043D\u0442 \u0438\u043B\u0438 \u043D\u0430\u0431\u043E\u0440 \u0432\u0430\u0440\u0438\u0430\u043D\u0442\u043E\u0432 \u0432 Figma.");
    const files = [];
    for (const frame of frames) {
      const format = purpose(frame);
      const icon = format === "important" && frame.findOne((n) => n.name.trim().toLowerCase() === "icon");
      const file = await exportFrame(icon || frame);
      Object.assign(file, { format, label: frame.name, size: [Math.round(frame.width), Math.round(frame.height)], iconOnly: !!icon });
      files.push(file);
    }
    const selection = figma.currentPage.selection;
    const set = frames[0].parent;
    if (frames.some((f) => f.parent.type === "COMPONENT_SET" && f.parent !== set)) throw Error("\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0432\u0430\u0440\u0438\u0430\u043D\u0442\u044B \u043E\u0434\u043D\u043E\u0433\u043E \u0448\u0430\u0431\u043B\u043E\u043D\u0430.");
    figma.ui.postMessage({ files, title: selection.length === 1 ? selection[0].name : set.type === "COMPONENT_SET" ? set.name : "\u0428\u0430\u0431\u043B\u043E\u043D\u044B \u0430\u0444\u0438\u0448" });
  } catch (e) {
    figma.ui.postMessage({ error: String(e.message || e) });
  }
};
