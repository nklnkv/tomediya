import {DOMParser} from '@xmldom/xmldom';

const svgNS = 'http://www.w3.org/2000/svg';
const elements = new Set(('svg g defs path rect circle ellipse line polyline polygon clipPath mask linearGradient radialGradient stop').split(' '));
const geometry = new Set(('width height x y x1 y1 x2 y2 cx cy r rx ry fx fy fr d points transform viewBox preserveAspectRatio fill-rule clip-rule stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset opacity fill-opacity stroke-opacity stop-opacity offset gradientUnits gradientTransform spreadMethod clipPathUnits maskUnits maskContentUnits mask-type').split(' '));
const paint = /^(?:none|transparent|black|white|currentColor|#[a-f\d]{3,8}|url\(#[\w.-]+\))$/i;
const fragment = /^url\(#[\w.-]+\)$/;

export function isVectorArt(xml) {
  if (!xml || /<!|<\?|&/.test(xml)) return false;
  try {
    const doc = new DOMParser({onError(){throw Error('Invalid SVG');}}).parseFromString(xml,'image/svg+xml');
    if (doc.documentElement?.tagName !== 'svg') return false;
    for (const node of Array.from(doc.getElementsByTagName('*'))) {
      if (node.namespaceURI !== svgNS || !elements.has(node.tagName)) return false;
      for (const attr of Array.from(node.attributes)) {
        const name = attr.name, value = attr.value;
        if (name === 'xmlns' && value === svgNS) continue;
        if (name === 'id' && /^[\w.-]+$/.test(value)) continue;
        if (['fill','stroke','stop-color'].includes(name) && paint.test(value)) continue;
        if (['mask','clip-path'].includes(name) && fragment.test(value)) continue;
        if (name === 'style' && node.tagName === 'mask' && /^mask-type:\s*(alpha|luminance);?$/.test(value)) continue;
        if (geometry.has(name) && /^[a-z\d .,%()+-]+$/i.test(value) && !/url/i.test(value)) continue;
        return false;
      }
    }
    return true;
  } catch { return false; }
}
