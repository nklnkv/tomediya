import {parseFragment,serialize} from 'parse5';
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

// Figma's 140px icon has a static 112px inner box. The animated frame can
// move 4px beyond it. Bleed the paint underneath the frame, keeping the
// padding box (and thus the photo, mask and pattern origin) at 14..126.
function extendIconBackground(tree){
  const main=tree.childNodes.find(n=>n.tagName==='main');
  const group=node=>attribute(node,'data-flow-role')==='group';
  const root=main?.childNodes.find(group);
  const inner=root?.childNodes.find(group);
  const style=inner?.attrs.find(a=>a.name==='style');
  if(!style)return;
  const css=style.value;
  const property=(text,key)=>new RegExp('(?:^|;)\\s*'+key+'\\s*:\\s*([^;]+)').exec(text)?.[1].trim();
  const inset=(text,size)=>property(text,'inset')===size ||
    ['top','right','bottom','left'].every(side=>property(text,side)===size);
  if(property(css,'position')!=='absolute' || !inset(css,'14px') || !/background(?:-color|-image)?:/.test(css))return;
  style.value+=';margin:-6px;border:6px solid transparent;border-radius:0;background-clip:border-box;overflow:visible';
  if(css.includes('gradient('))style.value+=';background-origin:border-box';
  // Full-size photo and decoration layers must reach the same edge.
  for(const layer of inner.childNodes.filter(group)){
    const paint=layer.attrs.find(a=>a.name==='style');
    if(!paint || property(paint.value,'position')!=='absolute')continue;
    const fillsBox=property(paint.value,'left')==='0px' && property(paint.value,'top')==='0px' &&
      property(paint.value,'width')==='112px' && property(paint.value,'height')==='112px';
    if(fillsBox || inset(paint.value,'0px')){
      paint.value+=';left:-6px;top:-6px;width:124px;height:124px';
    }
  }
}

export const webPolicy="sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
export function webDocument(layout,values,photo,format){
  const [w,h]=layout.canvas;
  const icon=format==='important' && layout.iconOnly && w===140 && h===140;
  let html=layout.html;
  if(values || icon){
    const tree=parseFragment(html);
    if(values)bindFields(tree,values);
    if(icon)extendIconBackground(tree);
    html=serialize(tree);
  }
  const body=html.replaceAll('{{PHOTO}}',photo||'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=');
  if(format==='important'){
    // The story frame is 140 × 140 CSS pixels at every breakpoint. Keep positioned
    // HTML in its own document so mobile browsers scale the photo and mask together.
    const scale=140/Math.max(w,h);
    return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}#card-art{position:absolute;left:50%;top:50%;width:${w}px;height:${h}px;transform:translate(-50%,-50%) scale(${scale});transform-origin:center}</style><div id="card-art">${body}</div>`;
  }
  return '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}body>svg{display:block;width:100%;height:100%}#card-art:target [data-field]{visibility:hidden!important}</style><svg id="card-art" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="xMidYMid '+(layout.fieldColors?'slice':'meet')+'"><foreignObject width="'+w+'" height="'+h+'"><div xmlns="http://www.w3.org/1999/xhtml">'+body+'</div></foreignObject></svg>';
}
