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

export function eventCard({template, title, caption, time, photo, ticketUrl, showId, detailUrl, webLayout, artworkHtml, fieldColors, preview = false}) {
  const variant = layouts[template.trim().toLocaleLowerCase('ru')] || 'basic';
  const card = element('article', 'event-card');
  card.dataset.layout = variant;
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

export function importantCard({template,title,dateLabel,dateKey,photoUrl,href,webLayout,artworkHtml,colorIndex=1}) {
  const link = element(href?'a':'div','story-link');
  if (href) link.href = href;
  const date = element('time','story-date',dateLabel);
  date.dateTime = dateKey;
  const icon = element('span','story-icon');
  icon.style.setProperty('--story-gradient-angle', Math.random() * 360 + 'deg');
  const face = element('span','story-face');
  const gap = element('span','story-gap');
  const art = element('span','story-art');
  // Shared poses keep the frame, gap and image moving together.
  const poses = Array.from({length:5},()=>cornerOffsets(4));
  poses.push(poses[0]);
  const duration = 14000 + Math.random()*6000;
  for (const [layer,inset,radius] of [[icon,10,18],[gap,12,16],[art,14,14]]) {
    const frames = poses.map(offsets=>({clipPath:'path("'+roundedShape(offsets,inset,radius,140,140)+'")',easing:'ease-in-out'}));
    layer.style.clipPath = frames[0].clipPath;
    layer.animate(frames,{duration,iterations:Infinity}).pause();
  }
  const variant = layouts[(template || '').trim().toLocaleLowerCase('ru')] || 'basic';
  art.dataset.layout = variant;
  art.style.setProperty('--story-fallback',['#ff4980','#ffdd34','#27e9d2'][colorIndex % 3]);
  if (photoUrl && ['best','solo','basic'].includes(variant)) {
    const photo = document.createElement('img');
    photo.src = photoUrl;
    photo.alt = '';
    photo.loading = 'lazy';
    photo.onerror = () => photo.remove();
    art.append(photo);
  }
  if(webLayout)art.replaceChildren(artworkFrame(webLayout,artworkHtml));
  icon.append(gap,art);
  face.append(date,icon,element('span','story-title',title));
  link.append(face);
  return link;
}
