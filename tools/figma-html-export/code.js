import {isVectorArt} from '../../publisher/vector-art.mjs';
// All reads happen in the selected document. The plugin never creates or edits nodes.
const dynamicNames = ['name', 'description', 'date', 'time'];
const purposes=['qtickets','post','story','site','important','banner','opengraph'];
function purpose(frame){
  const values=Object.values(frame.variantProperties||{}).concat(frame.name.split('=').pop());
  return values.map(v=>String(v).trim().toLowerCase()).find(v=>purposes.includes(v))
    || (Math.round(frame.width)===1200 && Math.round(frame.height)===630 ? 'opengraph' : undefined)
    || (Math.round(frame.width)===344 && Math.round(frame.height)===115 ? 'banner' : undefined);
}
const px = value => Math.round(value * 1000) / 1000 + 'px';
function color(paint) {
  const c = paint.color;
  return 'rgba(' + [c.r,c.g,c.b].map(n=>Math.round(n*255)).concat(paint.opacity === undefined ? 1 : paint.opacity).join(',') + ')';
}
// Figma's first transform row maps normalized coordinates to gradient stops.
function linearBackground(n,paints) {
  const top=paints[paints.length-1];
  if(top?.type==='SOLID' && top.opacity===1)return color(top);
  if(paints.length!==1 || top.type!=='GRADIENT_LINEAR')return;
  const [[x,y,offset]]=top.gradientTransform;
  const range=Math.abs(x)+Math.abs(y);
  if(!range)return;
  const start=offset+Math.min(x,0)+Math.min(y,0);
  const angle=Math.atan2(x/n.width,-y/n.height)*180/Math.PI;
  const stops=top.gradientStops.map(stop=>color({color:stop.color,opacity:stop.color.a*top.opacity})+' '+((stop.position-start)*100/range)+'%');
  return 'linear-gradient('+angle+'deg,'+stops.join(',')+')';
}
// A transformed angular paint on the frame itself cannot be exported as a
// bitmap: the frame also contains the editable title, button and portraits.
// For solid sectors, project the rays through the inverse Figma transform.
function angularBackground(n,paints) {
  const paint=paints[paints.length-1];
  if(paint?.type!=='GRADIENT_ANGULAR' || paint.opacity!==1 || paint.blendMode!=='NORMAL' ||
      paint.gradientStops.some(s=>s.color.a!==1))return;
  const [[a,b,c],[d,e,f]]=paint.gradientTransform, det=a*e-b*d;
  if(!(det>0))return;
  const cx=(e*(.5-c)-b*(.5-f))/det, cy=(a*(.5-f)-d*(.5-c))/det;
  const angle=t=>{
    const x=Math.cos(2*Math.PI*t), y=Math.sin(2*Math.PI*t);
    return Math.atan2(n.width*(e*x-b*y),-n.height*(a*y-d*x))*180/Math.PI;
  };
  const start=angle(0), stops=[];
  let previous;
  for(const stop of paint.gradientStops){
    const ink=color({color:stop.color});
    if(previous && previous.ink!==ink && stop.position-previous.position>0.00011)return;
    const at=stop.position===1?360:(angle(stop.position)-start+360)%360;
    stops.push(ink+' '+at+'deg');
    previous={ink,position:stop.position};
  }
  return 'conic-gradient(from '+start+'deg at '+100*cx+'% '+100*cy+'%, '+stops.join(',')+')';
}
function rect(node, frame) {
  const n = node.absoluteBoundingBox, f = frame.absoluteBoundingBox;
  return {x:n.x-f.x, y:n.y-f.y, w:n.width, h:n.height};
}
function textInfo(n, frame) {
  if(n.fontName===figma.mixed || n.fontSize===figma.mixed)throw Error('Разделите стили в текстовом слое «'+n.name+'».');
  const r=rect(n,frame), font=n.fontName, line=n.lineHeight, size=n.fontSize;
  const axes=font.variationSettings||{};
  const weight=axes.wght||n.fontWeight||400;
  const solid=Array.isArray(n.fills)&&n.fills.find(p=>p.visible!==false&&p.type==='SOLID');
  const stroke=Array.isArray(n.strokes)&&n.strokes.find(p=>p.visible!==false&&p.type==='SOLID');
  const css={
    'font-family':JSON.stringify(font.family)+',sans-serif',
    'font-size':px(size),'font-weight':weight,
    'line-height':line.unit==='PIXELS'?px(line.value):line.unit==='PERCENT'?line.value+'%':'normal',
    'text-align':n.textAlignHorizontal.toLowerCase(),color:solid?color(solid):'transparent',
    'white-space':'pre-wrap','overflow-wrap':'anywhere','margin':'0',
    'text-transform':({UPPER:'uppercase',LOWER:'lowercase',TITLE:'capitalize'})[n.textCase]||'none'
  };
  if(n.leadingTrim==='CAP_HEIGHT') {css['text-box-trim']='trim-both';css['text-box-edge']='cap alphabetic';}
  if(n.letterSpacing&&n.letterSpacing.unit==='PIXELS')css['letter-spacing']=px(n.letterSpacing.value);
  if(n.letterSpacing&&n.letterSpacing.unit==='PERCENT')css['letter-spacing']=n.letterSpacing.value/100+'em';
  if(Object.keys(axes).length)css['font-variation-settings']=Object.entries(axes).map(([k,v])=>"'"+k+"' "+v).join(',');
  let outline;
  if(stroke&&n.strokeWeight){
    if(n.strokeAlign==='OUTSIDE'&&!solid){outline={color:color(stroke),radius:n.strokeWeight};css.color=color(stroke);}
    else {css['-webkit-text-stroke']=px(n.strokeWeight)+' '+color(stroke);css['paint-order']='stroke fill';}
  }
  return {field:n.name.trim().toLowerCase(),layer:n.name,value:n.characters,css,outline,rect:r};
}
function groupInfo(parent,frame,nodes) {
  const r=rect(parent,frame), container=parent.parent;
  const bottom=parent.constraints?.vertical==='MAX'||
    (container?.layoutMode==='HORIZONTAL'&&container.counterAxisAlignItems==='MAX')||
    (container?.layoutMode==='VERTICAL'&&container.primaryAxisAlignItems==='MAX');
  const alignment={MIN:'flex-start',MAX:'flex-end',CENTER:'center',SPACE_BETWEEN:'space-between'};
  const css={position:'absolute',display:'flex','flex-direction':parent.layoutMode==='VERTICAL'?'column':'row',
    left:px(r.x),width:px(r.w),gap:px(parent.itemSpacing||0),'box-sizing':'border-box',
    'align-items':alignment[parent.counterAxisAlignItems]||'flex-start',
    'justify-content':alignment[parent.primaryAxisAlignItems]||'flex-start',
    padding:[parent.paddingTop,parent.paddingRight,parent.paddingBottom,parent.paddingLeft].map(px).join(' ')};
  if(bottom)css.bottom=px(frame.height-r.y-r.h);else css.top=px(r.y);
  if(parent.layoutSizingVertical==='FIXED')css.height=px(r.h);
  return {css,fields:parent.children.filter(c=>nodes.includes(c)).map(c=>c.name.trim().toLowerCase())};
}
// SVG has no angular gradient paint. For flat colour sectors, clip vector wedges
// to Figma's original Bézier paths. Smooth gradients keep the normal export path.
function angularVector(n) {
  if(n.type!=='VECTOR'||n.rotation||n.opacity!==1||(n.strokes||[]).some(p=>p.visible!==false)||
      (n.effects||[]).some(e=>e.visible!==false)||!Array.isArray(n.fills))return;
  const paints=n.fills.filter(p=>p.visible!==false);
  const paint=paints[0];
  if(paints.length!==1||paint.type!=='GRADIENT_ANGULAR'||paint.opacity!==1||paint.blendMode!=='NORMAL')return;
  const stops=paint.gradientStops;
  if(stops.length<2||stops.some(s=>s.color.a!==1))return;
  const ink=c=>'#'+[c.r,c.g,c.b].map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
  const sectors=[{from:0,fill:ink(stops[0].color)}];
  for(let i=1;i<stops.length;i++){
    const fill=ink(stops[i].color);
    if(fill===sectors[sectors.length-1].fill)continue;
    if(stops[i].position-stops[i-1].position>0.00011)return;
    sectors.push({from:(stops[i].position+stops[i-1].position)/2,fill});
  }
  const [[a,b,c],[d,e,f]]=paint.gradientTransform,det=a*e-b*d;
  if(!det||!n.fillGeometry.length)return;
  const w=n.width,h=n.height;
  const matrix=[w*e/det,-h*d/det,-w*b/det,h*a/det,
    w*(e*(.5-c)-b*(.5-f))/det,h*(a*(.5-f)-d*(.5-c))/det];
  const radius=1+Math.max(...[0,1].flatMap(x=>[0,1].map(y=>
    Math.hypot(a*x+b*y+c-.5,d*x+e*y+f-.5))));
  const point=t=>[radius*Math.cos(2*Math.PI*t),radius*Math.sin(2*Math.PI*t)].join(' ');
  const paths=n.fillGeometry.map(p=>'<path clip-rule="'+(p.windingRule==='EVENODD'?'evenodd':'nonzero')+'" d="'+p.data+'"/>').join('');
  const wedges=sectors.slice(1).map((s,i)=>{
    const end=sectors[i+2]?.from??1;
    return '<path fill="'+s.fill+'" d="M0 0 L'+point(s.from)+' A'+radius+' '+radius+' 0 '+(end-s.from>.5?1:0)+' 1 '+point(end)+' Z"/>';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><defs><clipPath id="outline">'+paths+'</clipPath></defs><g clip-path="url(#outline)"><rect width="'+w+'" height="'+h+'" fill="'+sectors[0].fill+'"/><g transform="matrix('+matrix.join(' ')+')">'+wedges+'</g></g></svg>';
}
async function artworkSource(node, scale, photo=false, fullBounds=false) {
  const rasterFill=Array.isArray(node.fills)&&node.fills.some(p=>p.visible!==false&&p.type==='IMAGE');
  if (!photo && !rasterFill) {
    const svg=angularVector(node) || await node.exportAsync({format:'SVG_STRING',svgOutlineText:true,useAbsoluteBounds:fullBounds});
    if (isVectorArt(svg)) {
      const encoded=encodeURIComponent(svg).replace(/%([0-9A-F]{2})/g,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
      return 'data:image/svg+xml;base64,'+figma.base64Encode(Uint8Array.from(encoded,c=>c.charCodeAt(0)));
    }
  }
  const bytes=await node.exportAsync({format:'PNG',constraint:{type:'SCALE',value:scale}});
  return 'data:image/png;base64,'+figma.base64Encode(bytes);
}
// A card can be narrower than the Figma component. Scale the entire tree,
// hooks and portraits together, retaining the gutters around the clock.
function fitPortraitIllustration(frame,group,css,layers) {
  const gutter=frame.width-group.width, ratio=group.height/group.width;
  const parts=group.children.filter(c=>c.visible!==false);
  if(gutter<0 || parts.length!==layers.length || layers.some(l=>l.css.position!=='absolute'))return;
  // Percentage padding resolves against the card width. Unlike transforms,
  // it also works in the site's restricted layout renderer.
  Object.assign(css,{left:'0',right:'0',margin:'0 auto',
    width:'min('+px(group.width)+', 100% - '+px(gutter)+')',height:'0',
    'padding-bottom':'min('+px(group.height)+', '+100*ratio+'% - '+px(gutter*ratio)+')'});
  layers.forEach((layer,i)=>{
    const box=rect(parts[i],group);
    const style=layer.css;
    delete style.right;
    delete style.bottom;
    Object.assign(style,{left:100*box.x/group.width+'%',top:100*box.y/group.height+'%',
      width:100*box.w/group.width+'%',height:100*box.h/group.height+'%'});
  });
}
// The site card uses the same component at every viewport. Export its children
// in layout order so that FILL, HUG and constraints survive a content change.
async function exportFlow(frame,site,iconOnly=false) {
  const align = {MIN:'flex-start',MAX:'flex-end',CENTER:'center',SPACE_BETWEEN:'space-between',BASELINE:'baseline'};
  const visible = n => (n.children || []).filter(c => c.visible !== false && !(iconOnly && n===frame && name(c)==='border'));
  const name = n => n.name.trim().toLowerCase();
  const isButton = n => name(n).startsWith('button') || /^(кнопка)(?:$|[ _/-])/.test(name(n));
  const isField = n => n.type === 'TEXT' && dynamicNames.includes(name(n));
  const slot = n => Number(/^comedian ([1-6])$/.exec(name(n))?.[1]||0);
  const slots=[];
  function collectSlots(parent){
    for(const child of visible(parent)){
      if(slot(child))slots.push(slot(child));
      else collectSlots(child);
    }
  }
  collectSlots(frame);
  const columns=slots.some(i=>i>4)?3:2;
  if(columns===3 && slots.sort().join('')!=='123456')
    throw Error('Для шести портретов нужны видимые слои comedian 1 — comedian 6 без повторов.');
  const templateSet=frame.type==='COMPONENT'?frame.parent:frame.parent?.parent;
  const quiz=columns===3 && ['бжв','большая жирная викторина'].includes(templateSet?.name?.trim().toLowerCase());
  const groupPhoto = n => name(n)==='group photo'||(templateSet?.name==='битва'&&name(n)==='ellipse 209');
  const photoLayer = n => (groupPhoto(n) || ['photo','people','comedian','rectangle 30','inner'].includes(name(n))) && Array.isArray(n.fills) && n.fills.some(p=>p.type==='IMAGE');
  function dynamic(n) { return isButton(n) || isField(n) || slot(n) || photoLayer(n) || visible(n).some(dynamic); }
  const openGraph=purpose(frame)==='opengraph';
  const buttons=[];
  function collectButtons(parent){
    for(const node of visible(parent)){
      if(isButton(node) && 'children' in node) buttons.push(node);
      else collectButtons(node);
    }
  }
  if(site)collectButtons(frame);
  if (site && (buttons.length !== 1 || !('children' in buttons[0]))) throw Error('В site нужен один видимый фрейм кнопки с именем button.');
  async function visit(n,parent,inButton) {
    const css = {'box-sizing':'border-box','min-width':'0','min-height':'0'};
    const role = site && buttons.includes(n) ? 'button' : isField(n) ? name(n) : 'group';
    const flex = ['HORIZONTAL','VERTICAL'].includes(n.layoutMode);
    const parentFlex = parent && ['HORIZONTAL','VERTICAL'].includes(parent.layoutMode);
    const absolute = parent && (!parentFlex || n.layoutPositioning === 'ABSOLUTE');
    css.position = absolute ? 'absolute' : 'relative';
    if(parentFlex && !absolute)css['flex-shrink']='0';
    // Figma's PNG already contains the rotation. Position the bitmap by its rendered bounds.
    const box=absolute && Math.abs(n.rotation||0)>0.001 && !dynamic(n) && !inButton ? n.absoluteBoundingBox : n;
    for (const [axis,dim,start,end] of [['Horizontal','width','left','right'],['Vertical','height','top','bottom']]) {
      const mode = n['layoutSizing'+axis];
      css[dim] = parent ? px(box[dim]) : '100%';
      if (absolute) {
        const pos = n.absoluteBoundingBox[axis==='Horizontal'?'x':'y'] - parent.absoluteBoundingBox[axis==='Horizontal'?'x':'y'];
        const constraint = n.constraints?.[axis.toLowerCase()] || 'MIN';
        const far = parent[dim]-pos-box[dim];
        // The text column grows downwards when the actual event title wraps.
        if(openGraph && parent===frame && name(n)==='info' && axis==='Vertical')css.top=px(pos);
        else if (constraint==='MAX') css[end]=px(far);
        else if (constraint==='CENTER') css[start]='calc(50% + '+px(pos-parent[dim]/2)+')';
        else if (constraint==='SCALE') {
          css[start]=(100*pos/parent[dim])+'%';
          css[dim]=(100*box[dim]/parent[dim])+'%';
        } else {
          css[start]=px(pos);
          if (constraint==='STRETCH') { css[end]=px(far); css[dim]='auto'; }
        }
      } else if (parent) {
        if (mode==='FILL') {
          const mainAxis = (axis==='Horizontal') === (parent.layoutMode==='HORIZONTAL');
          if (mainAxis) { css.flex='1 1 0%'; css[dim]='0px'; }
          else { css['align-self']='stretch'; css[dim]='auto'; }
        }
      }
      if (parent && mode==='HUG') css[dim] = dim==='height'?'auto':'fit-content';
      for(const bound of ['min','max']){
        const value=n[bound+(dim==='width'?'Width':'Height')];
        if(Number.isFinite(value))css[bound+'-'+dim]=px(value);
      }
    }
    if (slot(n)) {
      if(n.vectorPaths?.length!==1)throw Error('Для «'+n.name+'» нужен один замкнутый векторный контур.');
      const i=slot(n)-1,side=Math.max(n.width,n.height);
      return {role:'group',slot:i+1,mask:{path:n.vectorPaths[0].data,w:n.width,h:n.height},
        css:{...css,overflow:'hidden'},children:[{role:'image',photo:true,
          css:{position:'absolute',width:(100*columns*side/n.width)+'%',height:(200*side/n.height)+'%',
            left:(100*((n.width-side)/2-(i%columns)*side)/n.width)+'%',
            top:(100*((n.height-side)/2-Math.floor(i/columns)*side)/n.height)+'%'},src:'{{PHOTO}}'}]};
    }
    if (n.type==='TEXT') {
      const text=textInfo(n,frame);
      Object.assign(css,text.css);
      // Keep the story caption below the branch and to the left of the trunk.
      if(quiz && purpose(frame)==='story' && role==='description')css['max-width']=px(frame.width/3);
      return {role:role==='group'?'text':role,css,text:n.characters,outline:text.outline};
    }
    const paints=Array.isArray(n.fills)?n.fills.filter(p=>p.visible!==false):[];
    const pattern=paints[paints.length-1];
    const solidBase=paints[0]?.type==='SOLID' ? paints[0] : null;
    const tiled=pattern?.type==='PATTERN' && paints.length===(solidBase?2:1);
    const simplePaint=!paints.length || (paints.length===1 && solidBase) || tiled;
    const geometry=['FRAME','INSTANCE','COMPONENT','GROUP','RECTANGLE'].includes(n.type);
    const strokes=Array.isArray(n.strokes)?n.strokes.filter(p=>p.visible!==false):[];
    const weight=n.strokeWeight;
    const solidStroke=geometry && strokes.length===1 && strokes[0].type==='SOLID' &&
      Number.isFinite(weight) && weight>0 && !n.dashPattern?.length &&
      ['strokeTopWeight','strokeRightWeight','strokeBottomWeight','strokeLeftWeight']
        .every(key=>n[key]===undefined || n[key]===weight);
    const supported=geometry && simplePaint && !(n.effects||[]).some(e=>e.visible!==false) &&
      (!strokes.length || solidStroke) && !n.isMask &&
      !visible(n).some(c=>c.isMask) && Math.abs(n.rotation||0)<0.001;
    // Keep an illustration's rotated paths in their shared SVG coordinate
    // system. Fitting each tightly cropped path into its selection box distorts it.
    const illustration=!flex && name(n)==='illustration' && 'children' in n;
    if (parent && (photoLayer(n) || (!dynamic(n) && !inButton && (!supported || illustration)))) {
      const photo=photoLayer(n);
      const src=await artworkSource(n,site?2:1,photo,(openGraph || illustration) && !n.rotation);
      // A replaced element with auto dimensions uses its intrinsic bitmap size.
      // Let a normal layout box resolve all four insets before sizing the image.
      const imageCss={position:'absolute',left:'0',top:'0',width:'100%',height:'100%'};
      const layer={role:'group',css,children:[{role:'image',css:imageCss,src,photo}]};
      if(photo){
        const fill=paints.find(p=>p.type==='IMAGE');
        imageCss['object-fit']=fill.scaleMode==='FIT'?'contain':'cover';
        // Preserve Figma's crop when the editor replaces the photo.
        if((openGraph || purpose(frame)==='banner') && fill.scaleMode==='CROP' && fill.imageTransform){
          const [[w,xy,x],[yx,h,y]]=fill.imageTransform;
          if(!xy && !yx && w>0 && h>0){
            css.overflow='hidden';
            layer.children[0].crop={width:100/w+'%',height:100/h+'%',left:-100*x/w+'%',top:-100*y/h+'%'};
          }
        }
        if(n.type==='VECTOR'){
          if(n.vectorPaths?.length!==1)throw Error('Для сменного фото «'+n.name+'» нужен один замкнутый контур.');
          layer.mask={path:n.vectorPaths[0].data,w:n.width,h:n.height};
        }
        if(typeof n.cornerRadius==='number' && n.cornerRadius>0){css['border-radius']=px(n.cornerRadius);css.overflow='hidden';}
        if(groupPhoto(n))layer.groupPhoto=true;
      }
      return layer;
    }
    if (!parent || flex || 'children' in n || supported) {
      if(n.layoutMode==='GRID')throw Error('Для «'+n.name+'» используйте горизонтальный или вертикальный Auto Layout.');
      if (flex) Object.assign(css,{display:'flex','flex-direction':n.layoutMode==='HORIZONTAL'?'row':'column',
        'justify-content':align[n.primaryAxisAlignItems],'align-items':align[n.counterAxisAlignItems],
        'flex-wrap':n.layoutWrap==='WRAP'?'wrap':'nowrap',gap:px(n.itemSpacing||0),
        padding:[n.paddingTop,n.paddingRight,n.paddingBottom,n.paddingLeft].map(px).join(' ')});
      if(flex && n.itemSpacing<0) css.gap='0px';
      if(n.layoutWrap==='WRAP' && Number.isFinite(n.counterAxisSpacing))css['row-gap']=px(n.counterAxisSpacing);
      if(typeof n.opacity==='number' && n.opacity<1)css.opacity=n.opacity;
      const styles='getCSSAsync' in n ? await n.getCSSAsync() : {};
      if(typeof n.cornerRadius==='number')css['border-radius']=px(n.cornerRadius);
      for(const key of ['background','background-color','border','border-radius','box-shadow','opacity']){
        if(styles[key] && !/var\(|url\(/.test(styles[key]))css[key]=styles[key];
      }
      if(solidBase && simplePaint)css.background=color(solidBase);
      if(!parent && !simplePaint)css.background=angularBackground(n,paints)||css.background;
      if(openGraph && !parent && !simplePaint && !css.background)css.background=linearBackground(n,paints);
      if(tiled) {
        const paint=pattern;
        if(paint.tileType!=='RECTANGULAR' || paint.spacing.x || paint.spacing.y || paint.opacity!==1)
          throw Error('Для узора «'+n.name+'» требуется прямоугольная плитка без интервалов с непрозрачностью 100%.');
        const tile=await figma.getNodeByIdAsync(paint.sourceNodeId);
        const scale=paint.scalingFactor;
        const src=await artworkSource(tile,Math.min(2,Math.max(0.25,scale*2)));
        css['background-image']='url('+src+')';
        css['background-size']=px(tile.width*scale)+' '+px(tile.height*scale);
        css['background-position']=({START:'left',CENTER:'center',END:'right'}[paint.horizontalAlignment]||'left')+' '+({START:'top',CENTER:'center',END:'bottom'}[paint.verticalAlignment]||'top');
        css['background-repeat']='repeat';
      } else if(paints.length && !css.background)throw Error('Вынесите заливку «'+n.name+'» в отдельный декоративный слой.');
      if(n.clipsContent)css.overflow='hidden';
      const children=await Promise.all(visible(n).map(c=>visit(c,n,inButton||isButton(n))));
      if(quiz && site && parent===frame && illustration && children.filter(c=>c.slot).length===6)
        fitPortraitIllustration(frame,n,css,children);
      // Move the story text together so descenders retain the original gap.
      if(quiz && purpose(frame)==='story' && css.position==='relative' &&
          children.some(c=>c.role==='description') && children.some(c=>c.role==='name')) css.top='18px';
      if(solidStroke){
        // Paint separately from the flex box: a Figma stroke does not add HTML padding.
        delete css.border;
        const outside=n.strokeAlign==='OUTSIDE'?weight:n.strokeAlign==='CENTER'?weight/2:0;
        const inside=weight-outside;
        const ink=color(strokes[0]);
        if(outside){
          const shadow='0 0 0 '+px(outside)+' '+ink;
          css['box-shadow']=css['box-shadow']?shadow+', '+css['box-shadow']:shadow;
        }
        if(inside) children.push({role:'stroke',css:{position:'absolute',top:'0',left:'0',
          width:'100%',height:'100%','border-radius':'inherit','pointer-events':'none',
          'box-shadow':'inset 0 0 0 '+px(inside)+' '+ink}});
      }
      if(flex && n.itemSpacing<0) {
        const flow=children.filter(c=>c.css.position!=='absolute');
        for(const child of flow.slice(1)) child.css[n.layoutMode==='HORIZONTAL'?'margin-left':'margin-top']=px(n.itemSpacing);
      }
      const result={role,css,children};
      if(role==='button' && n.type==='INSTANCE'){
        const main=await n.getMainComponentAsync();
        if(!main)throw Error('Не удалось прочитать компонент «'+n.name+'».');
        if(main.parent?.type==='COMPONENT_SET'){
          const states=['default','hover','pressed'];
          const props=main.variantProperties||{};
          const axis=Object.keys(props).find(k=>states.includes(String(props[k]).toLowerCase()));
          if(axis){
            const variants=main.parent.children.filter(c=>c.type==='COMPONENT' &&
              Object.keys(props).every(k=>k===axis || c.variantProperties?.[k]===props[k]));
            const outer={},face={};
            for(const [key,value] of Object.entries(css)){
              if(/^(?:position|left|right|top|bottom|width|height|min-|max-|align-self|flex$|flex-(grow|shrink|basis))/.test(key))outer[key]=value;
              else face[key]=value;
            }
            const faces=[];
            for(const state of states){
              const variant=variants.find(c=>String(c.variantProperties?.[axis]).toLowerCase()===state);
              if(!variant)throw Error('У «'+n.name+'» отсутствует вариант '+axis+'='+state+'.');
              const view=variant.id===main.id?{css:{...face},children}:await visit(variant,null,true);
              view.role='group';
              view.buttonState=state;
              view.css.position='relative';
              view.css.width='100%';
              view.css.height='100%';
              faces.push(view);
            }
            return {role,css:outer,children:faces};
          }
        }
      }
      return result;
    }
    return {role:'image',css,src:await artworkSource(n,site?2:1)};
  }
  return visit(frame,null,false);
}

async function exportFrame(frame) {
  const nodes=[];
  function collect(parent){
    for(const n of parent.children||[]){
      if(n.visible===false)continue;
      if(n.type==='TEXT'&&dynamicNames.includes(n.name.trim().toLowerCase()))nodes.push(n);
      else if('children' in n)collect(n);
    }
  }
  collect(frame);
  const fields=nodes.map(n=>textInfo(n,frame));
  if(new Set(fields.map(f=>f.field)).size!==fields.length)throw Error('Во фрейме «'+frame.name+'» повторяется имя текстового поля.');
  const groups=[];
  for(const p of new Set(nodes.map(n=>n.parent))){
    const children=p.children.filter(n=>n.visible);
    if(['VERTICAL','HORIZONTAL'].includes(p.layoutMode)&&children.length>1&&children.every(n=>nodes.includes(n)&&n.layoutPositioning!=='ABSOLUTE')){
      groups.push(groupInfo(p,frame,children));
    }
  }
  const width=Math.round(frame.width),height=Math.round(frame.height);
  const name=frame.name.trim()||'poster';
  const svg=await frame.exportAsync({format:'SVG_STRING',svgIdAttribute:true,svgOutlineText:false,useAbsoluteBounds:true});
  return {name,width,height,fields,groups,svg};
}
figma.skipInvisibleInstanceChildren=false;
figma.showUI(__html__,{width:430,height:365});
figma.ui.onmessage=async msg=>{
  if(msg.type!=='export')return;
  try{
    const frames=[];
    for(const n of figma.currentPage.selection){
      if(n.type==='COMPONENT_SET')frames.push(...n.children);else frames.push(n);
    }
    if(!frames.length||frames.some(n=>!['FRAME','COMPONENT','INSTANCE'].includes(n.type)))throw Error('Выберите фрейм, компонент или набор вариантов в Figma.');
    const files=[];
    for(const frame of frames){
      const format=purpose(frame);
      const icon=format==='important'&&frame.findOne(n=>n.name.trim().toLowerCase()==='icon');
      const file=await exportFrame(icon||frame);
      const site=format==='site' || (!format && file.width===375 && file.height===210);
      if (icon || site || (format && format!=='important')) file.flow=await exportFlow(icon||frame,site,!!icon);
      Object.assign(file,{format,label:frame.name,size:[Math.round(frame.width),Math.round(frame.height)],iconOnly:!!icon});
      files.push(file);
    }
    const selection=figma.currentPage.selection;
    const set=frames[0].parent;
    if(frames.some(f=>f.parent.type==='COMPONENT_SET'&&f.parent!==set))throw Error('Выберите варианты одного шаблона.');
    // Keep the filename used by the panel on a second export of the abbreviated set.
    const title=set.type==='COMPONENT_SET'&&set.name.trim().toLowerCase()==='бжв'
      ? 'большая жирная викторина'
      : selection.length===1?selection[0].name:set.type==='COMPONENT_SET'?set.name:'Шаблоны афиш';
    figma.ui.postMessage({files,title});
  }catch(e){figma.ui.postMessage({error:String(e.message||e)});}
};
