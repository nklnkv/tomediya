import slots from './solo-photo-slots.json' with {type:'json'};

// Source frame 4536:3486. The comedian instance clips a scaled 1232 × 1200 variant.
// Slot coordinates come from component set 4536:3311, before the instance transform.
const variantWidth = 1232;
const variantHeight = 1200;
function matchesCanvas(width, height, canvasWidth, canvasHeight) {
  return Math.abs(width - height * canvasWidth / canvasHeight) <= 1.5;
}
function imageAt(src, [x, y, width, height], fit = 'none') {
  return `<image href="${src}" x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="${fit}"/>`;
}
function rawPhoto(src, layer) {
  const [width, height] = layer.box;
  const image = layer.image
    ? `<g transform="scale(${width} ${height})"><g transform="matrix(${layer.image.join(' ')})">${imageAt(src, [0,0,1,1])}</g></g>`
    : imageAt(src, [0,0,width,height], 'xMidYMid slice');
  return `<g transform="matrix(${layer.transform.join(' ')})"><svg width="${width}" height="${height}" overflow="hidden">${image}</svg></g>`;
}

export function soloPhotoSource({name, width, height, hash, src}) {
  const slot = Object.hasOwn(slots, name) ? slots[name] : undefined;
  const candidates = slot?.raw.filter(layer => layer.pixels[0] === width && layer.pixels[1] === height) || [];
  const original = slot?.raw.find(layer => layer.hash === hash)
    || Object.values(slots).flatMap(entry => entry.raw).find(layer => layer.hash === hash);
  const raw = original || (candidates.length === 1 ? candidates[0] : null);
  let portrait;
  if (raw) {
    portrait = rawPhoto(src, raw);
  } else if (matchesCanvas(width, height, variantWidth, variantHeight)) {
    // Already exported as a clipped comedian variant, including its positioning.
    portrait = imageAt(src, [0, 0, variantWidth, variantHeight]);
  } else if (slot?.exportBounds && matchesCanvas(width, height, ...slot.exportBounds.slice(2))) {
    // An export of the inner comic component can include artwork outside its frame.
    portrait = imageAt(src, slot.exportBounds);
  } else {
    // A replacement upload occupies the shared 800 × 1200 portrait slot.
    portrait = imageAt(src, [216, 0, 800, 1200], 'xMidYMin slice');
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="2048" viewBox="0 0 2048 2048">
    <rect width="2048" height="2048" fill="#181819"/>
    <svg x="-177" y="594" width="2403" height="2340" viewBox="0 0 1232 1200" preserveAspectRatio="none" overflow="hidden">${portrait}</svg>
  </svg>`;
}
