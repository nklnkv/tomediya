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
  return serialize(tree);
}

export const webPolicy="sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
export function webDocument(layout,values,photo){
  const [w,h]=layout.canvas;
  const body=(values?bindHtml(layout.html,values):layout.html).replaceAll('{{PHOTO}}',photo||'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=');
  return '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}body>svg{display:block;width:100%;height:100%}#card-art:target [data-field]{visibility:hidden!important}</style><svg id="card-art" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="xMidYMid '+(layout.fieldColors?'slice':'meet')+'"><foreignObject width="'+w+'" height="'+h+'"><div xmlns="http://www.w3.org/1999/xhtml">'+body+'</div></foreignObject></svg>';
}
