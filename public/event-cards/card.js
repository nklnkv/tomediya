export const layouts = {
  'лучший стендап': 'best',
  'только новый стендап': 'new',
  'пенный стендап': 'beer',
  'пятничный стендап': 'friday',
  'субботний стендап': 'saturday',
  'длинный стендап': 'long',
  'ночной стендап': 'night',
  'сольный концерт': 'solo',
  'открытый микрофон': 'mic',
  'шоу №1': 'cats',
  'шоу №2': 'finger'
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function artworkFrame(url, artworkHtml){
  const frame=element('iframe','catalog-artwork');
  frame.setAttribute('sandbox','');
  frame.setAttribute('aria-hidden','true');
  frame.tabIndex=-1;
  frame.loading='lazy';
  if (artworkHtml) frame.srcdoc=artworkHtml;
  else frame.src=url;
  return frame;
}

// Panel previews and older event feeds may omit the import metadata.
async function readFieldColors(url) {
  const response = await fetch(url);
  if (!response.ok) return {};
  const template = document.createElement('template');
  template.innerHTML = await response.text();
  const colors = {};
  for (const field of template.content.querySelectorAll('[data-field]')) {
    colors[field.dataset.field] = field.style.color;
  }
  return colors;
}

// Rebuild only supported layout nodes. Imported markup stays outside the page DOM.
const flowStyles = new Set(('object-fit object-position position left right top bottom width height min-width min-height max-width max-height display flex flex-direction flex-shrink flex-wrap justify-content align-items align-self gap row-gap padding padding-left padding-right padding-top padding-bottom box-sizing background background-color border border-radius box-shadow opacity -webkit-text-stroke-color -webkit-text-stroke-width overflow font-family font-weight font-size font-variation-settings font-style line-height letter-spacing text-align text-transform text-box-trim text-box-edge white-space overflow-wrap color margin -webkit-text-stroke paint-order').split(' '));
function renderSiteFlow(root,card,fields,unit) {
  function build(node) {
    const role=node.dataset.flowRole;
    const field=fields[role];
    const el=field || document.createElement(role==='image'?'img':'div');
    if (['default','hover','pressed'].includes(node.dataset.buttonState)) el.dataset.buttonState=node.dataset.buttonState;
    if (role==='text' || role==='date') el.textContent=node.textContent;
    if (role==='image') {
      const src=node.getAttribute('src')||'';
      if (/^(?:data:image\/(?:png|jpeg|webp);base64,|\/event-photo\/|\/event-cards\/comedian\.png$)/.test(src)) el.src=src;
      el.alt='';
      el.draggable=false;
    }
    el.style.cssText='all:unset;display:block;box-sizing:border-box';
    for (const key of node.style) {
      if (!flowStyles.has(key) && !/^(?:flex-(?:basis|grow)|border-(?:(?:top|right|bottom|left)-(?:color|style|width)|(?:top|bottom)-(?:left|right)-radius)|background-(?:color|image|size|position(?:-[xy])?|repeat|origin|clip)|column-gap|margin-(?:top|bottom|left|right))$/.test(key)) continue;
      let value=node.style.getPropertyValue(key);
      if(key==='background-image' && /^url\(["']?data:image\/png;base64,[A-Za-z0-9+/=]+["']?\)$/i.test(value)) {
        el.style.backgroundImage=value;
        continue;
      }
      if (/url\(|var\(|image-set\(|attr\(|[\\@]/i.test(value)) continue;
      if (key==='position' && !['relative','absolute'].includes(value)) continue;
      if (key==='font-family') value=value.replace(/["']?Martian Grotesk["']?/gi,'Martian');
      value=value.replace(/(-?[\d.]+)px\b/g,(_,n)=>'calc('+n+' * var(--flow-unit))');
      el.style.setProperty(key,value);
    }
    if (['name','description'].includes(role) && el.textContent.includes('\n')) el.style.whiteSpace='pre-line';
    if (el.dataset.buttonState) el.style.setProperty("--button-display",el.style.display);
    if(role==='stroke'){
      el.style.pointerEvents='none';
      el.setAttribute('aria-hidden','true');
    }
    if(/^polygon\([0-9.,%\s-]+\)$/.test(node.style.clipPath))el.style.clipPath=node.style.clipPath;
    if(/^[1-4]$/.test(node.dataset.portraitSlot))el.dataset.portraitSlot=node.dataset.portraitSlot;
    const radius=Number(node.dataset.outline);
    if (radius>0 && radius<=32) {
      const defs=document.createElementNS('http://www.w3.org/2000/svg','svg');
      const id='flow-outline-'+crypto.randomUUID();
      defs.setAttribute('width','0');defs.setAttribute('height','0');defs.style.position='absolute';
      defs.innerHTML='<filter id="'+id+'" x="-25%" y="-50%" width="150%" height="200%"><feMorphology operator="dilate" radius="'+radius+'"/><feComposite in2="SourceGraphic" operator="out"/></filter>';
      el.append(defs);
      el.style.filter='url(#'+id+')';
    }
    if (role==='button') {
      if(el.matches('a'))el.style.cursor='pointer';
      el.replaceChildren();
    }
    if (!field || role==='button') {
      for (const child of node.children) if(child.hasAttribute('data-flow-role'))el.append(build(child));
    }
    if (role==='button' && !el.matches('a,.event-buy-preview')) el.textContent='Ссылка уточняется';
    // Older archives put STRETCH directly on an img. Give its insets a
    // non-replaced containing box so intrinsic PNG dimensions cannot win.
    if (role==='image' && el.style.position==='absolute' &&
        ((el.style.width==='auto' && el.style.left && el.style.right) ||
         (el.style.height==='auto' && el.style.top && el.style.bottom))) {
      const box=document.createElement('div');
      box.style.cssText=el.style.cssText;
      el.style.cssText='display:block;width:100%;height:100%';
      box.append(el);
      return box;
    }
    return el;
  }
  const layer=root.querySelector(':scope > [data-flow-role]');
  if (!layer?.hasAttribute('data-flow-role'))return;
  const content=build(layer);
  content.classList.add('site-flow');
  card.style.setProperty('--flow-unit',unit || 'calc(100cqh / '+(parseFloat(root.style.height)||210)+')');
  card.replaceChildren(content);
}

const illustrationFiles = {
  new:'caterpillar.svg', friday:'friday.svg', saturday:'champaigne.svg',
  night:'stars.svg', cats:'cats.svg', finger:'finger.svg', mic:'stool.svg',
};

let nextRulerPattern = 0;
function eventRuler() {
  const strip = element('span','event-illustration event-ruler');
  const svg = svgNode('svg',{viewBox:'0 0 57 100',preserveAspectRatio:'xMinYMax meet','aria-hidden':'true'});
  const id = 'event-ruler-' + ++nextRulerPattern;
  const pattern = svgNode('pattern',{id,width:57,height:100,patternUnits:'userSpaceOnUse'});
  pattern.append(svgNode('image',{href:'/event-cards/ruler.svg',width:57,height:100}));
  svg.append(pattern,svgNode('rect',{width:'100%',height:100,fill:'url(#'+id+')'}));
  strip.append(svg);
  return strip;
}

export function eventCard({template, title, caption, time, photo, ticketUrl, showId, detailUrl, webLayout, artworkHtml, siteFlow, flowRoot, fieldColors, preview = false}) {
  const variant = layouts[template.trim().toLocaleLowerCase('ru')] || 'basic';
  const card = element('article', 'event-card');
  card.dataset.layout = variant;
  if (!webLayout && illustrationFiles[variant]) {
    const art = element('img','event-illustration');
    art.src = '/event-cards/' + illustrationFiles[variant];
    art.alt = '';
    art.draggable = false;
    card.append(art);
  } else if (!webLayout && variant === 'long') {
    card.append(eventRuler());
  }
  if ((variant === 'best' || variant === 'night') && !document.getElementById('event-title-outside')) {
    // Subtract the glyph itself from its expanded silhouette.
    const defs = document.createElement('template');
    defs.innerHTML = `<svg width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute">
      <defs><filter id="event-title-outside" x="-10%" y="-50%" width="120%" height="200%" color-interpolation-filters="sRGB">
        <feMorphology in="SourceAlpha" operator="dilate" radius="3" result="expanded"/>
        <feComposite in="expanded" in2="SourceAlpha" operator="out" result="outline"/>
        <feFlood flood-color="#f0eee3"/>
        <feComposite in2="outline" operator="in"/>
      </filter></defs></svg>`;
    document.body.append(defs.content);
  }
  function showColor() {
    let hash = 0;
    for (const char of String(showId || title)) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
    card.dataset.layout = 'basic';
    card.dataset.color = ['pink', 'yellow', 'aqua'][hash % 3];
  }
  if (photo && (variant === 'solo' || variant === 'best')) {
    const image = element('img', 'event-photo');
    image.onerror = () => { image.remove(); showColor(); };
    image.src = photo;
    image.alt = '';
    image.loading = 'lazy';
    card.append(image);
  } else if (['best','solo','basic'].includes(variant)) showColor();
  const clock = element(time.includes(' · ')?'span':'time', 'event-clock', time);
  if(clock.tagName==='TIME')clock.dateTime = time;
  const info = element('div', 'event-info');
  const copy = element('div', 'event-copy');
  if (caption) copy.append(element('p', 'event-caption', caption));
  const heading = element('h3','event-title');
  if(detailUrl){
    const link=element('a','event-title-link',title);
    link.href=detailUrl;
    link.draggable=false;
    heading.append(link);
    card.classList.add('has-detail');
    card.addEventListener('pointerdown', e => {
      if (e.isPrimary && e.button === 0 && !e.target.closest('.event-buy')) {
        card.classList.add('is-pressed');
      }
    });
    for (const type of ['pointerup','pointercancel','pointerleave','lostpointercapture']) {
      card.addEventListener(type, () => card.classList.remove('is-pressed'));
    }
    card.addEventListener('click',e=>{
      if(e.defaultPrevented || e.target.closest('a,.event-caption,.event-clock') || !window.getSelection().isCollapsed)return;
      if(e.ctrlKey||e.metaKey)window.open(link.href,'_blank','noopener');
      else location.assign(link.href);
    });
  }else heading.textContent=title;
  copy.append(heading);
  const buy = element(ticketUrl ? 'a' : 'span', 'event-buy ticket-button');
  buy.append(element('span','ticket-button-label',ticketUrl || preview ? 'Билеты' : 'Ссылка уточняется'));
  if (preview) buy.classList.add('event-buy-preview');
  if (ticketUrl) {
    buy.href = ticketUrl;
    buy.setAttribute('aria-haspopup','dialog');
    if (showId) buy.dataset.showId = String(showId);
    buy.setAttribute('aria-label','Билеты — '+title);
  }
  info.append(copy, buy);
  card.append(clock, info);
  if(webLayout){
    card.classList.add('imported-site-card');
    if (flowRoot || siteFlow) {
      const fields=Object.assign(Object.create(null),{name:heading,description:element('p','event-caption',caption),time:clock,button:buy});
      function mount(root) {
        if (root) renderSiteFlow(root,card,fields);
      }
      if (flowRoot) mount(flowRoot);
      else void fetch(webLayout).then(async response=>{
        if (response.ok) mount(new DOMParser().parseFromString(await response.text(),'text/html').querySelector('main[data-site-flow="1"]'));
      }).catch(()=>{});
      return card;
    }
    card.append(artworkFrame(webLayout + '#card-art', artworkHtml));
    const applyColors = colors => {
      if (colors.name) heading.style.color = colors.name;
      if (colors.description && caption) copy.firstElementChild.style.color = colors.description;
      if (colors.time) clock.style.color = colors.time;
    };
    if (fieldColors) applyColors(fieldColors);
    else void readFieldColors(webLayout).then(applyColors).catch(() => {});
  }
  return card;
}

export function cornerOffsets(maxRadius) {
  return Array.from({length:4}, () => {
    const angle = Math.random() * 2 * Math.PI, radius = Math.sqrt(Math.random()) * maxRadius;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  });
}
export function roundedShape(offsets,inset,radius,width,height) {
  const corners = [[inset,inset],[width-inset,inset],[width-inset,height-inset],[inset,height-inset]]
    .map(([x,y],i) => [x+offsets[i][0],y+offsets[i][1]]);
  let path = '';
  corners.forEach(([x,y],i) => {
    function direction(index) {
      const dx = corners[index][0]-x, dy = corners[index][1]-y;
      const length = Math.hypot(dx,dy);
      return [dx/length,dy/length];
    }
    const incoming = direction((i+3)%4), outgoing = direction((i+1)%4);
    const point = (a,b) => [x+radius*(a*incoming[0]+b*outgoing[0]),y+radius*(a*incoming[1]+b*outgoing[1])]
      .map(n=>n.toFixed(2)).join(' ');
    // Two tangent cubics create a continuous, superellipse-like corner.
    path += (i?' L':'M') + point(2,0) +
      ' C'+point(1.05719,0)+' '+point(.58579,0)+' '+point(.29289,.29289)+
      ' S'+point(0,1.05719)+' '+point(0,2);
  });
  return path+' Z';
}

function mountStoryFlow(root, art) {
  const width = parseFloat(root?.style.width);
  const height = parseFloat(root?.style.height);
  if (!(width > 0 && height > 0) || !root.querySelector(':scope > [data-flow-role]')) return false;
  const scale = 140 / Math.max(width, height);
  const canvas = element('span', 'story-flow-canvas');
  canvas.style.width = width * scale + 'px';
  canvas.style.height = height * scale + 'px';
  renderSiteFlow(root, canvas, Object.create(null), scale + 'px');
  art.replaceChildren(canvas);
  return true;
}

let nextStoryShape = 0;

function svgNode(tag, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  return node;
}

function frameStory(icon, art) {
  const id = 'story-shape-' + ++nextStoryShape;
  const poses = Array.from({length:5},()=>roundedShape(cornerOffsets(4),10,18,140,140));
  poses.push(poses[0]);
  const svg = svgNode('svg',{class:'story-outline',viewBox:'0 0 140 140','aria-hidden':'true'});
  const defs = svgNode('defs');
  const path = svgNode('path',{id,d:poses[0]});
  path.append(svgNode('animate',{attributeName:'d',values:poses.join(';'),
    dur:(14 + Math.random()*6)+'s',repeatCount:'indefinite',calcMode:'spline',
    keyTimes:'0;0.2;0.4;0.6;0.8;1',keySplines:Array(5).fill('0.42 0 0.58 1').join(';')}));
  const clip = svgNode('clipPath',{id:id+'-clip'});
  clip.append(svgNode('use',{href:'#'+id}));
  const mask = svgNode('mask',{id:id+'-rim',maskUnits:'userSpaceOnUse',x:0,y:0,width:140,height:140});
  mask.append(svgNode('use',{href:'#'+id,fill:'none',stroke:'white','stroke-width':4}));
  defs.append(path,clip,mask);
  svg.append(defs,svgNode('use',{href:'#'+id,fill:'none',stroke:'var(--bg)','stroke-width':8}));
  const rim = element('span','story-rim');
  rim.style.mask = 'url(#'+id+'-rim)';
  icon.style.clipPath = 'url(#'+id+'-clip)';
  icon.append(art,svg,rim);
}



export function importantArtwork({template,photoUrl,webLayout,artworkHtml,importantFlow,flowRoot,colorIndex=1}) {
  const art = element('span','story-art');
  const variant = layouts[(template || '').trim().toLocaleLowerCase('ru')] || 'basic';
  art.dataset.layout = variant;
  art.style.setProperty('--story-fallback',['#ff4980','#ffdd34','#27e9d2'][colorIndex % 3]);
  if (!webLayout && illustrationFiles[variant]) {
    const illustration = element('img','story-illustration');
    illustration.alt = '';
    illustration.src = '/event-cards/' + illustrationFiles[variant];
    art.append(illustration);
  }
  if (!webLayout && variant === 'long') {
    const strip = element('span','story-ruler');
    // Four 57px tiles cover the 140px icon at its original horizontal offset.
    for (let i=0; i<4; i++) {
      const tile = document.createElement('img');
      tile.alt = '';
      tile.src = '/event-cards/ruler.svg';
      strip.append(tile);
    }
    art.append(strip);
  }
  if (photoUrl && ['best','solo','basic'].includes(variant)) {
    const photo = document.createElement('img');
    photo.src = photoUrl;
    photo.alt = '';
    photo.loading = 'lazy';
    photo.onerror = () => photo.remove();
    art.append(photo);
  }
  if (webLayout) {
    const fallback = () => art.replaceChildren(artworkFrame(webLayout, artworkHtml));
    if (flowRoot) {
      if (!mountStoryFlow(flowRoot, art)) fallback();
    } else if (importantFlow) {
      void fetch(webLayout).then(async response => {
        if (!response.ok) return fallback();
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        if (!mountStoryFlow(doc.querySelector('main'), art)) fallback();
      }).catch(fallback);
    } else fallback();
  }
  return art;
}

export function importantCard(options) {
  const {title,dateLabel,dateKey,href}=options;
  const link = element(href?'a':'div','story-link');
  if (href) link.href = href;
  const date = element('time','story-date',dateLabel);
  date.dateTime = dateKey;
  const icon = element('span','story-icon');
  icon.style.setProperty('--story-gradient-angle', Math.random() * 360 + 'deg');
  const face = element('span','story-face');
  frameStory(icon,importantArtwork(options));
  face.append(date,icon,element('span','story-title',title));
  link.append(face);
  return link;
}
