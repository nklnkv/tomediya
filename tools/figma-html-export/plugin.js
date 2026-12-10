var __defProp = Object.defineProperty;
var __defProps = Object.defineProperties;
var __getOwnPropDescs = Object.getOwnPropertyDescriptors;
var __getOwnPropSymbols = Object.getOwnPropertySymbols;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __propIsEnum = Object.prototype.propertyIsEnumerable;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __spreadValues = (a, b) => {
  for (var prop in b || (b = {}))
    if (__hasOwnProp.call(b, prop))
      __defNormalProp(a, prop, b[prop]);
  if (__getOwnPropSymbols)
    for (var prop of __getOwnPropSymbols(b)) {
      if (__propIsEnum.call(b, prop))
        __defNormalProp(a, prop, b[prop]);
    }
  return a;
};
var __spreadProps = (a, b) => __defProps(a, __getOwnPropDescs(b));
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
function angularVector(n) {
  if (n.type !== "VECTOR" || n.rotation || n.opacity !== 1 || n.strokes.some((p) => p.visible !== false) || n.effects.some((e2) => e2.visible !== false) || !Array.isArray(n.fills)) return;
  const paints = n.fills.filter((p) => p.visible !== false);
  const paint = paints[0];
  if (paints.length !== 1 || paint.type !== "GRADIENT_ANGULAR" || paint.opacity !== 1 || paint.blendMode !== "NORMAL") return;
  const stops = paint.gradientStops;
  if (stops.length < 2 || stops.some((s) => s.color.a !== 1)) return;
  const ink = (c2) => "#" + [c2.r, c2.g, c2.b].map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
  const sectors = [{ from: 0, fill: ink(stops[0].color) }];
  for (let i = 1; i < stops.length; i++) {
    const fill = ink(stops[i].color);
    if (fill === sectors[sectors.length - 1].fill) continue;
    if (stops[i].position - stops[i - 1].position > 11e-5) return;
    sectors.push({ from: (stops[i].position + stops[i - 1].position) / 2, fill });
  }
  const [[a, b, c], [d, e, f]] = paint.gradientTransform, det = a * e - b * d;
  if (!det || !n.fillGeometry.length) return;
  const w = n.width, h = n.height;
  const matrix = [
    w * e / det,
    -h * d / det,
    -w * b / det,
    h * a / det,
    w * (e * (0.5 - c) - b * (0.5 - f)) / det,
    h * (a * (0.5 - f) - d * (0.5 - c)) / det
  ];
  const radius = 1 + Math.max(...[0, 1].flatMap((x) => [0, 1].map((y) => Math.hypot(a * x + b * y + c - 0.5, d * x + e * y + f - 0.5))));
  const point = (t) => [radius * Math.cos(2 * Math.PI * t), radius * Math.sin(2 * Math.PI * t)].join(" ");
  const paths = n.fillGeometry.map((p) => '<path clip-rule="' + (p.windingRule === "EVENODD" ? "evenodd" : "nonzero") + '" d="' + p.data + '"/>').join("");
  const wedges = sectors.slice(1).map((s, i) => {
    var _a, _b;
    const end = (_b = (_a = sectors[i + 2]) == null ? void 0 : _a.from) != null ? _b : 1;
    return '<path fill="' + s.fill + '" d="M0 0 L' + point(s.from) + " A" + radius + " " + radius + " 0 " + (end - s.from > 0.5 ? 1 : 0) + " 1 " + point(end) + ' Z"/>';
  }).join("");
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none"><defs><clipPath id="outline">' + paths + '</clipPath></defs><g clip-path="url(#outline)"><rect width="' + w + '" height="' + h + '" fill="' + sectors[0].fill + '"/><g transform="matrix(' + matrix.join(" ") + ')">' + wedges + "</g></g></svg>";
}
async function exportFlow(frame, site, iconOnly = false) {
  var _a;
  const align = { MIN: "flex-start", MAX: "flex-end", CENTER: "center", SPACE_BETWEEN: "space-between", BASELINE: "baseline" };
  const visible = (n) => (n.children || []).filter((c) => c.visible !== false && !(iconOnly && n === frame && name(c) === "border"));
  const name = (n) => n.name.trim().toLowerCase();
  const isButton = (n) => name(n).startsWith("button") || /^(кнопка)(?:$|[ _/-])/.test(name(n));
  const isField = (n) => n.type === "TEXT" && dynamicNames.includes(name(n));
  const slot = (n) => {
    var _a2;
    return Number(((_a2 = /^comedian ([1-4])$/.exec(name(n))) == null ? void 0 : _a2[1]) || 0);
  };
  const templateSet = frame.type === "COMPONENT" ? frame.parent : (_a = frame.parent) == null ? void 0 : _a.parent;
  const groupPhoto = (n) => name(n) === "group photo" || (templateSet == null ? void 0 : templateSet.name) === "\u0431\u0438\u0442\u0432\u0430" && name(n) === "ellipse 209";
  const photoLayer = (n) => (groupPhoto(n) || ["photo", "people", "comedian", "rectangle 30", "inner"].includes(name(n))) && Array.isArray(n.fills) && n.fills.some((p) => p.type === "IMAGE");
  function dynamic(n) {
    return isButton(n) || isField(n) || slot(n) || photoLayer(n) || visible(n).some(dynamic);
  }
  const buttons = [];
  function collectButtons(parent) {
    for (const node of visible(parent)) {
      if (isButton(node) && "children" in node) buttons.push(node);
      else collectButtons(node);
    }
  }
  if (site) collectButtons(frame);
  if (site && (buttons.length !== 1 || !("children" in buttons[0]))) throw Error("\u0412 site \u043D\u0443\u0436\u0435\u043D \u043E\u0434\u0438\u043D \u0432\u0438\u0434\u0438\u043C\u044B\u0439 \u0444\u0440\u0435\u0439\u043C \u043A\u043D\u043E\u043F\u043A\u0438 \u0441 \u0438\u043C\u0435\u043D\u0435\u043C button.");
  async function visit(n, parent, inButton) {
    var _a2, _b, _c, _d, _e, _f;
    const css = { "box-sizing": "border-box", "min-width": "0", "min-height": "0" };
    const role = site && buttons.includes(n) ? "button" : isField(n) ? name(n) : "group";
    const flex = ["HORIZONTAL", "VERTICAL"].includes(n.layoutMode);
    const parentFlex = parent && ["HORIZONTAL", "VERTICAL"].includes(parent.layoutMode);
    const absolute = parent && (!parentFlex || n.layoutPositioning === "ABSOLUTE");
    css.position = absolute ? "absolute" : "relative";
    if (parentFlex && !absolute) css["flex-shrink"] = "0";
    const box = absolute && Math.abs(n.rotation || 0) > 1e-3 && !dynamic(n) && !inButton ? n.absoluteBoundingBox : n;
    for (const [axis, dim, start, end] of [["Horizontal", "width", "left", "right"], ["Vertical", "height", "top", "bottom"]]) {
      const mode = n["layoutSizing" + axis];
      css[dim] = parent ? px(box[dim]) : "100%";
      if (absolute) {
        const pos = n.absoluteBoundingBox[axis === "Horizontal" ? "x" : "y"] - parent.absoluteBoundingBox[axis === "Horizontal" ? "x" : "y"];
        const constraint = ((_a2 = n.constraints) == null ? void 0 : _a2[axis.toLowerCase()]) || "MIN";
        const far = parent[dim] - pos - box[dim];
        if (constraint === "MAX") css[end] = px(far);
        else if (constraint === "CENTER") css[start] = "calc(50% + " + px(pos - parent[dim] / 2) + ")";
        else if (constraint === "SCALE") {
          css[start] = 100 * pos / parent[dim] + "%";
          css[dim] = 100 * box[dim] / parent[dim] + "%";
        } else {
          css[start] = px(pos);
          if (constraint === "STRETCH") {
            css[end] = px(far);
            css[dim] = "auto";
          }
        }
      } else if (parent) {
        if (mode === "FILL") {
          const mainAxis = axis === "Horizontal" === (parent.layoutMode === "HORIZONTAL");
          if (mainAxis) {
            css.flex = "1 1 0%";
            css[dim] = "0px";
          } else {
            css["align-self"] = "stretch";
            css[dim] = "auto";
          }
        }
      }
      if (parent && mode === "HUG") css[dim] = dim === "height" ? "auto" : "fit-content";
      for (const bound of ["min", "max"]) {
        const value = n[bound + (dim === "width" ? "Width" : "Height")];
        if (Number.isFinite(value)) css[bound + "-" + dim] = px(value);
      }
    }
    if (slot(n)) {
      if (((_b = n.vectorPaths) == null ? void 0 : _b.length) !== 1) throw Error("\u0414\u043B\u044F \xAB" + n.name + "\xBB \u043D\u0443\u0436\u0435\u043D \u043E\u0434\u0438\u043D \u0437\u0430\u043C\u043A\u043D\u0443\u0442\u044B\u0439 \u0432\u0435\u043A\u0442\u043E\u0440\u043D\u044B\u0439 \u043A\u043E\u043D\u0442\u0443\u0440.");
      const i = slot(n) - 1, side = Math.max(n.width, n.height);
      return {
        role: "group",
        slot: i + 1,
        mask: { path: n.vectorPaths[0].data, w: n.width, h: n.height },
        css: __spreadProps(__spreadValues({}, css), { overflow: "hidden" }),
        children: [{
          role: "image",
          photo: true,
          css: {
            position: "absolute",
            width: 200 * side / n.width + "%",
            height: 200 * side / n.height + "%",
            left: 100 * ((n.width - side) / 2 - i % 2 * side) / n.width + "%",
            top: 100 * ((n.height - side) / 2 - Math.floor(i / 2) * side) / n.height + "%"
          },
          src: "{{PHOTO}}"
        }]
      };
    }
    if (n.type === "TEXT") {
      const text = textInfo(n, frame);
      Object.assign(css, text.css);
      return { role: role === "group" ? "text" : role, css, text: n.characters, outline: text.outline };
    }
    const paints = Array.isArray(n.fills) ? n.fills.filter((p) => p.visible !== false) : [];
    const pattern = paints[paints.length - 1];
    const solidBase = ((_c = paints[0]) == null ? void 0 : _c.type) === "SOLID" ? paints[0] : null;
    const tiled = (pattern == null ? void 0 : pattern.type) === "PATTERN" && paints.length === (solidBase ? 2 : 1);
    const simplePaint = !paints.length || paints.length === 1 && solidBase || tiled;
    const geometry = ["FRAME", "INSTANCE", "COMPONENT", "GROUP", "RECTANGLE"].includes(n.type);
    const strokes = Array.isArray(n.strokes) ? n.strokes.filter((p) => p.visible !== false) : [];
    const weight = n.strokeWeight;
    const solidStroke = geometry && strokes.length === 1 && strokes[0].type === "SOLID" && Number.isFinite(weight) && weight > 0 && !((_d = n.dashPattern) == null ? void 0 : _d.length) && ["strokeTopWeight", "strokeRightWeight", "strokeBottomWeight", "strokeLeftWeight"].every((key) => n[key] === void 0 || n[key] === weight);
    const supported = geometry && simplePaint && !(n.effects || []).some((e) => e.visible !== false) && (!strokes.length || solidStroke) && !n.isMask && !visible(n).some((c) => c.isMask) && Math.abs(n.rotation || 0) < 1e-3;
    if (parent && (photoLayer(n) || !dynamic(n) && !inButton && !supported)) {
      const photo = photoLayer(n);
      const vector = !photo && angularVector(n);
      const bytes2 = vector ? Uint8Array.from(vector, (c) => c.charCodeAt(0)) : await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: site ? 2 : 1 } });
      const mime = vector ? "svg+xml" : "png";
      const imageCss = { position: "absolute", left: "0", top: "0", width: "100%", height: "100%" };
      const layer = { role: "group", css, children: [{ role: "image", css: imageCss, src: "data:image/" + mime + ";base64," + figma.base64Encode(bytes2), photo }] };
      if (photo) {
        const fill = paints.find((p) => p.type === "IMAGE");
        imageCss["object-fit"] = fill.scaleMode === "FIT" ? "contain" : "cover";
        if (n.type === "VECTOR") {
          if (((_e = n.vectorPaths) == null ? void 0 : _e.length) !== 1) throw Error("\u0414\u043B\u044F \u0441\u043C\u0435\u043D\u043D\u043E\u0433\u043E \u0444\u043E\u0442\u043E \xAB" + n.name + "\xBB \u043D\u0443\u0436\u0435\u043D \u043E\u0434\u0438\u043D \u0437\u0430\u043C\u043A\u043D\u0443\u0442\u044B\u0439 \u043A\u043E\u043D\u0442\u0443\u0440.");
          layer.mask = { path: n.vectorPaths[0].data, w: n.width, h: n.height };
        }
        if (typeof n.cornerRadius === "number" && n.cornerRadius > 0) {
          css["border-radius"] = px(n.cornerRadius);
          css.overflow = "hidden";
        }
        if (groupPhoto(n)) layer.groupPhoto = true;
      }
      return layer;
    }
    if (!parent || flex || "children" in n || supported) {
      if (n.layoutMode === "GRID") throw Error("\u0414\u043B\u044F \xAB" + n.name + "\xBB \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0439\u0442\u0435 \u0433\u043E\u0440\u0438\u0437\u043E\u043D\u0442\u0430\u043B\u044C\u043D\u044B\u0439 \u0438\u043B\u0438 \u0432\u0435\u0440\u0442\u0438\u043A\u0430\u043B\u044C\u043D\u044B\u0439 Auto Layout.");
      if (flex) Object.assign(css, {
        display: "flex",
        "flex-direction": n.layoutMode === "HORIZONTAL" ? "row" : "column",
        "justify-content": align[n.primaryAxisAlignItems],
        "align-items": align[n.counterAxisAlignItems],
        "flex-wrap": n.layoutWrap === "WRAP" ? "wrap" : "nowrap",
        gap: px(n.itemSpacing || 0),
        padding: [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map(px).join(" ")
      });
      if (flex && n.itemSpacing < 0) css.gap = "0px";
      if (n.layoutWrap === "WRAP" && Number.isFinite(n.counterAxisSpacing)) css["row-gap"] = px(n.counterAxisSpacing);
      if (typeof n.opacity === "number" && n.opacity < 1) css.opacity = n.opacity;
      const styles = "getCSSAsync" in n ? await n.getCSSAsync() : {};
      if (typeof n.cornerRadius === "number") css["border-radius"] = px(n.cornerRadius);
      for (const key of ["background", "background-color", "border", "border-radius", "box-shadow", "opacity"]) {
        if (styles[key] && !/var\(|url\(/.test(styles[key])) css[key] = styles[key];
      }
      if (solidBase && simplePaint) css.background = color(solidBase);
      if (tiled) {
        const paint = pattern;
        if (paint.tileType !== "RECTANGULAR" || paint.spacing.x || paint.spacing.y || paint.opacity !== 1)
          throw Error("\u0414\u043B\u044F \u0443\u0437\u043E\u0440\u0430 \xAB" + n.name + "\xBB \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043F\u0440\u044F\u043C\u043E\u0443\u0433\u043E\u043B\u044C\u043D\u0430\u044F \u043F\u043B\u0438\u0442\u043A\u0430 \u0431\u0435\u0437 \u0438\u043D\u0442\u0435\u0440\u0432\u0430\u043B\u043E\u0432 \u0441 \u043D\u0435\u043F\u0440\u043E\u0437\u0440\u0430\u0447\u043D\u043E\u0441\u0442\u044C\u044E 100%.");
        const tile = await figma.getNodeByIdAsync(paint.sourceNodeId);
        const scale = paint.scalingFactor;
        const bytes2 = await tile.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: Math.min(2, Math.max(0.25, scale * 2)) } });
        css["background-image"] = "url(data:image/png;base64," + figma.base64Encode(bytes2) + ")";
        css["background-size"] = px(tile.width * scale) + " " + px(tile.height * scale);
        css["background-position"] = ({ START: "left", CENTER: "center", END: "right" }[paint.horizontalAlignment] || "left") + " " + ({ START: "top", CENTER: "center", END: "bottom" }[paint.verticalAlignment] || "top");
        css["background-repeat"] = "repeat";
      } else if (paints.length && !css.background) throw Error("\u0412\u044B\u043D\u0435\u0441\u0438\u0442\u0435 \u0437\u0430\u043B\u0438\u0432\u043A\u0443 \xAB" + n.name + "\xBB \u0432 \u043E\u0442\u0434\u0435\u043B\u044C\u043D\u044B\u0439 \u0434\u0435\u043A\u043E\u0440\u0430\u0442\u0438\u0432\u043D\u044B\u0439 \u0441\u043B\u043E\u0439.");
      if (n.clipsContent) css.overflow = "hidden";
      const children = await Promise.all(visible(n).map((c) => visit(c, n, inButton || isButton(n))));
      if (solidStroke) {
        delete css.border;
        const outside = n.strokeAlign === "OUTSIDE" ? weight : n.strokeAlign === "CENTER" ? weight / 2 : 0;
        const inside = weight - outside;
        const ink = color(strokes[0]);
        if (outside) {
          const shadow = "0 0 0 " + px(outside) + " " + ink;
          css["box-shadow"] = css["box-shadow"] ? shadow + ", " + css["box-shadow"] : shadow;
        }
        if (inside) children.push({ role: "stroke", css: {
          position: "absolute",
          top: "0",
          left: "0",
          width: "100%",
          height: "100%",
          "border-radius": "inherit",
          "pointer-events": "none",
          "box-shadow": "inset 0 0 0 " + px(inside) + " " + ink
        } });
      }
      if (flex && n.itemSpacing < 0) {
        const flow = children.filter((c) => c.css.position !== "absolute");
        for (const child of flow.slice(1)) child.css[n.layoutMode === "HORIZONTAL" ? "margin-left" : "margin-top"] = px(n.itemSpacing);
      }
      const result = { role, css, children };
      if (role === "button" && n.type === "INSTANCE") {
        const main = await n.getMainComponentAsync();
        if (!main) throw Error("\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043F\u0440\u043E\u0447\u0438\u0442\u0430\u0442\u044C \u043A\u043E\u043C\u043F\u043E\u043D\u0435\u043D\u0442 \xAB" + n.name + "\xBB.");
        if (((_f = main.parent) == null ? void 0 : _f.type) === "COMPONENT_SET") {
          const states = ["default", "hover", "pressed"];
          const props = main.variantProperties || {};
          const axis = Object.keys(props).find((k) => states.includes(String(props[k]).toLowerCase()));
          if (axis) {
            const variants = main.parent.children.filter((c) => c.type === "COMPONENT" && Object.keys(props).every((k) => {
              var _a3;
              return k === axis || ((_a3 = c.variantProperties) == null ? void 0 : _a3[k]) === props[k];
            }));
            const outer = {}, face = {};
            for (const [key, value] of Object.entries(css)) {
              if (/^(?:position|left|right|top|bottom|width|height|min-|max-|align-self|flex$|flex-(grow|shrink|basis))/.test(key)) outer[key] = value;
              else face[key] = value;
            }
            const faces = [];
            for (const state of states) {
              const variant = variants.find((c) => {
                var _a3;
                return String((_a3 = c.variantProperties) == null ? void 0 : _a3[axis]).toLowerCase() === state;
              });
              if (!variant) throw Error("\u0423 \xAB" + n.name + "\xBB \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0432\u0430\u0440\u0438\u0430\u043D\u0442 " + axis + "=" + state + ".");
              const view = variant.id === main.id ? { css: __spreadValues({}, face), children } : await visit(variant, null, true);
              view.role = "group";
              view.buttonState = state;
              view.css.position = "relative";
              view.css.width = "100%";
              view.css.height = "100%";
              faces.push(view);
            }
            return { role, css: outer, children: faces };
          }
        }
      }
      return result;
    }
    const bytes = await n.exportAsync({ format: "PNG", constraint: { type: "SCALE", value: site ? 2 : 1 } });
    return { role: "image", css, src: "data:image/png;base64," + figma.base64Encode(bytes) };
  }
  return visit(frame, null, false);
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
      const site = format === "site" || !format && file.width === 375 && file.height === 210;
      if (icon || site || format && format !== "important") file.flow = await exportFlow(icon || frame, site, !!icon);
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
