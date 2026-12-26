import {parseFragment,serialize} from 'parse5';
import previews from './assets/event-opengraph.json' with {type:'json'};
import banners from './assets/event-banners.json' with {type:'json'};

// Defaults from Figma, section 4533:3250. A variant imported via ZIP takes precedence.
const bannerLayouts=new Map(Object.entries(banners).map(([key,html])=>[key,{html,canvas:[344,115],size:[344,115]}]));
const previewLayouts=new Map(Object.entries(previews).map(([key,html])=>[key,{html,canvas:[1200,630],size:[1200,630],usesSchedule:false}]));
export const bundledBanner=template=>lookup(bannerLayouts,template);
export const bundledOpenGraph=template=>lookup(previewLayouts,template);

// Each mask shows a different cell of the same 3×2 image. Enlarge the face
// around that cell's centre without moving the mask or changing the saved PNG.
export function frameQuizPortraits(html,template){
  if(!html.includes('data-portrait-slot="6"')||!['большая жирная викторина','бжв'].includes(String(template||'').trim().replace(/\s+/g,' ').toLowerCase()))return html;
  // The responsive site card imports only inline dimensions, not stylesheets.
  return html.replace(/(data-portrait-slot="[1-6]"[^>]*>\s*<img\b[^>]*?\sstyle=")([^"]*)"/g,(_,prefix,style)=>{
    const zoomed=style.replace(/(^|;)\s*(width|height|left|top)\s*:\s*(-?[\d.]+)%/g,(_,sep,prop,value)=>{
      const centre=prop==='left'||prop==='top'?50:0;
      return sep+prop+':'+(centre+(Number(value)-centre)*2.5)+'%';
    });
    return prefix+zoomed+'"';
  });
}

function lookup(layouts,template){
  const key=String(template||'').trim().toLowerCase().replaceAll('ё','е');
  if(key==='шоу для женщин')return layouts.get('стендап для женщин');
  if(key==='комедийная битва')return layouts.get('битва');
  if(key==='съемка сольника')return layouts.get('съёмка сольника');
  if(key.startsWith('подкаты:'))return layouts.get('подкаты');
  return layouts.get(key);
}

const attribute=(node,name)=>node.attrs?.find(a=>a.name===name)?.value;
function walk(node,fn){
  fn(node);
  for(const child of node.childNodes||[])walk(child,fn);
}
// A site variant contributes artwork and field colours to the shared event card.
export function siteArtwork(layout) {
  if (layout.fieldColors) return layout;
  let siteFlow = false;
  const fieldColors = {};
  walk(parseFragment(layout.html), node => {
    if (node.tagName==='main' && attribute(node,'data-site-flow')==='1') siteFlow=true;
    const field = attribute(node, 'data-field');
    if (!['name','description','time'].includes(field)) return;
    const color = /(?:^|;)\s*color\s*:\s*([^;]+)/i.exec(attribute(node, 'style') || '');
    if (color) fieldColors[field] = color[1].trim();
  });
  return {...layout, fieldColors, siteFlow};
}

export function bindHtml(source,values,inherited){
  const tree=parseFragment(source);
  bindFields(tree,values,inherited);
  return serialize(tree);
}
function bindFields(tree,values,inherited){
  walk(tree,n=>{
    const field=attribute(n,'data-field');
    if(!field)return;
    const value=inherited&&['name','description'].includes(field)?'':String(values[field]??'');
    n.childNodes=[{nodeName:'#text',value,parentNode:n}];
  });
  if(inherited){
    const tree2=parseFragment(bindHtml(inherited,values));
    const parent=tree.childNodes.find(n=>n.tagName==='main')||tree;
    parent.childNodes.push(...tree2.childNodes);
  }
}

export const webPolicy="sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
export function webDocument(layout,values,photo,format){
  const [w,h]=layout.canvas;
  const html=values?bindHtml(layout.html,values):layout.html;
  const body=html.replaceAll('{{PHOTO}}',photo||'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=');
  if(format==='important'){
    // The story frame is 140 × 140 CSS pixels at every breakpoint. Keep positioned
    // HTML in its own document so mobile browsers scale the photo and mask together.
    const scale=140/Math.max(w,h);
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}#card-art{position:absolute;left:50%;top:50%;width:${w}px;height:${h}px;transform:translate(-50%,-50%) scale(${scale});transform-origin:center}</style><div id="card-art">${body}</div>`;
  }
  return '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}body>svg{display:block;width:100%;height:100%}#card-art:target [data-field]{visibility:hidden!important}</style><svg id="card-art" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="xMidYMid '+(layout.fieldColors?'slice':'meet')+'"><foreignObject width="'+w+'" height="'+h+'"><div xmlns="http://www.w3.org/1999/xhtml">'+body+'</div></foreignObject></svg>';
}
