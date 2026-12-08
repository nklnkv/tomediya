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

export function eventCard({template, title, caption, time, photo, ticketUrl, showId, detailUrl, preview = false}) {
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
      if(e.defaultPrevented || e.target.closest('a') || !window.getSelection().isCollapsed)return;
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
  return card;
}
