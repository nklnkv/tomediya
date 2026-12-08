const dynamicNames = ["name", "description", "date", "time"];
const formats = { "640x379": "qtickets", "640x355": "qtickets", "1080x1350": "post", "1080x1920": "story" };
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
  if (n.fontName === figma.mixed || n.fontSize === figma.mixed) throw Error("Разделите стили в текстовом слое «" + n.name + "».");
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
  if (new Set(fields.map((f) => f.field)).size !== fields.length) throw Error("Во фрейме «" + frame.name + "» повторяется имя текстового поля.");
  const groups = [];
  for (const p of new Set(nodes.map((n) => n.parent))) {
    const children = p.children.filter((n) => n.visible);
    if (["VERTICAL", "HORIZONTAL"].includes(p.layoutMode) && children.length > 1 && children.every((n) => nodes.includes(n) && n.layoutPositioning !== "ABSOLUTE")) {
      groups.push(groupInfo(p, frame, children));
    }
  }
  const width = Math.round(frame.width), height = Math.round(frame.height);
  const name = formats[width + "x" + height] || frame.name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || "poster";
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
    if (!frames.length || frames.some((n) => !["FRAME", "COMPONENT", "INSTANCE"].includes(n.type))) throw Error("Выберите фрейм, компонент или набор вариантов в Figma.");
    const files = [];
    for (const frame of frames) files.push(await exportFrame(frame));
    figma.ui.postMessage({ files });
  } catch (e) {
    figma.ui.postMessage({ error: String(e.message || e) });
  }
};
