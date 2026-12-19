import * as booking from '/booking.js';
import {eventCard, importantCard, setStoryTime, storyOffsets, inwardCornerOffsets, roundedShape} from '/event-cards/card.js';
// An optional decoration must never block the schedule or the ticket widget.
const snow = import('/snow.js').catch(() => null);
const get = id => document.getElementById(id);
const list = get('events'), status = get('status'), dates = get('dates');
const shortcuts = document.querySelector('.shortcuts');
const zone = 'Asia/Tomsk';
const formatter = options => new Intl.DateTimeFormat('ru-RU', {timeZone: zone, ...options});
const dayKey = new Intl.DateTimeFormat('sv-SE', {timeZone: zone});
const dateFmt = formatter({day:'numeric', month:'long'});
const fullWeekday = formatter({weekday:'long'});
const timeFmt = formatter({hour:'2-digit', minute:'2-digit'});
const weekday = formatter({weekday:'short'}), month = formatter({month:'long'});
const today = dayKey.format(new Date());
const dayMs = 86400000;
function offset(key, days) {
  return new Date(Date.parse(key + 'T12:00:00Z') + days * dayMs).toISOString().slice(0,10);
}
const tomorrow = offset(today, 1);
let events = [], selected;
let groups = new Map(), days = [], rendered = 0;
const batch = 3;
const header = document.querySelector('header'), calendarBar = document.querySelector('nav');
const storyRail = get('important-events');
const content = document.querySelector('.page-content');
const touchLayout = matchMedia('(pointer:coarse)');
function pageScroller() {
  return touchLayout.matches ? content : document.scrollingElement;
}
let visibilityFrame = 0;
let manualScroll = false;
let centeredRow;
let measuredScrollY = pageScroller().scrollTop;
let lastRowTick = -Infinity;
for (const type of ['touchmove','wheel','keydown']) {
  window.addEventListener(type, event => {
    if (type === 'keydown' && !['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(event.key)) return;
    manualScroll = true;
  }, {passive:true});
}
const edgeOpacity = visibility => String(0.3 + 0.7 * visibility);
const posterEdgeMotion = matchMedia('(prefers-reduced-motion:no-preference)');
const maxAngle = Math.PI / 10;
function clearCardEdge(item) {
  if (!item.classList.contains('at-scroll-edge')) return;
  item.classList.remove('at-scroll-edge');
  for (const prop of ['opacity','--wheel-tilt','--wheel-depth','--wheel-eye']) item.style.removeProperty(prop);
}
function setCardEdge(item, {visible, halfSize, direction, radius = 0, fadeLimit = 1, eye}) {
  const eased = visible * visible * (3 - 2 * visible);
  item.classList.add('at-scroll-edge');
  item.style.opacity = edgeOpacity(Math.min(eased, fadeLimit));
  if (!posterEdgeMotion.matches) return;
  const tilt = Math.sign(direction) * maxAngle * (1 - eased);
  // Keep the nearer edge behind the front plane as the card turns.
  const depth = Math.max(radius * (1 - Math.cos(tilt)), halfSize * Math.abs(Math.sin(tilt)));
  item.style.setProperty('--wheel-tilt', tilt + 'rad');
  item.style.setProperty('--wheel-depth', -depth + 'px');
  if (eye) item.style.setProperty('--wheel-eye', eye);
}
posterEdgeMotion.addEventListener('change',queueVisibilityUpdate);
function queueVisibilityUpdate() {
  if (visibilityFrame) return;
  visibilityFrame = requestAnimationFrame(() => {
    visibilityFrame = 0;
    const top = header.getBoundingClientRect().bottom;
    const {top:bottom, height:calendarHeight} = calendarBar.getBoundingClientRect();
    const midpoint = (top + bottom) / 2;
    const gridBounds = list.getBoundingClientRect();
    const centerX = gridBounds.left + gridBounds.width / 2;
    const halfWindow = Math.max(1, (bottom - top) / 2);
    const wheelRadius = halfWindow / maxAngle;
    let nearestRow, nearestDistance = Infinity;
    // Measure before writing styles; cards in the same grid row share a top.
    const cards = Array.from(list.children, item => ({item, bounds:item.getBoundingClientRect()}));
    let above = -Infinity, below = Infinity;
    for (const {bounds} of cards) {
      if (!bounds.height) continue;
      if (bounds.bottom <= top) above = Math.max(above, bounds.top);
      if (bounds.top >= bottom) below = Math.min(below, bounds.top);
    }
    for (const {item, bounds} of cards) {
      if (!bounds.height) continue;
      const visibleHeight = Math.max(0, Math.min(bounds.bottom, bottom) - Math.max(bounds.top, top));
      const visible = Math.min(1, visibleHeight / bounds.height);
      const halfHeight = bounds.height / 2;
      const distance = Math.abs(midpoint - bounds.top - halfHeight);
      if (visibleHeight > 0 && distance < nearestDistance) {
        nearestDistance = distance;
        nearestRow = item;
      }
      const nextToEnter = bounds.top === above || bounds.top === below;
      const overlap = Math.max(0, bounds.bottom - bottom);
      if ((!posterEdgeMotion.matches && !overlap) || (visible === 0 && !nextToEnter) || visible === 1) {
        clearCardEdge(item);
        continue;
      }
      setCardEdge(item, {
        visible, halfSize:halfHeight, direction:midpoint - bounds.top - halfHeight, radius:wheelRadius,
        // The calendar starts covering cards before they reach the screen edge.
        fadeLimit:overlap ? Math.max(0, 1 - overlap / calendarHeight) : 1,
        eye:(centerX - bounds.left) + 'px ' + (midpoint - bounds.top) + 'px'
      });
    }
    if (manualScroll && pageScroller().scrollTop !== measuredScrollY && centeredRow && nearestRow &&
        nearestRow !== centeredRow && performance.now() - lastRowTick >= 80) {
      navigator.vibrate?.(8);
      lastRowTick = performance.now();
    }
    centeredRow = nearestRow;
    measuredScrollY = pageScroller().scrollTop;
  });
}
window.addEventListener('resize',queueVisibilityUpdate);
const layoutObserver = new ResizeObserver(queueVisibilityUpdate);
for (const node of [header,calendarBar,list,storyRail]) layoutObserver.observe(node);
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}
function dateLabel(key) {
  const date = new Date(key + 'T12:00:00Z');
  const prefix = key === today ? 'Сегодня, ' : key === tomorrow ? 'Завтра, ' : '';
  return prefix + dateFmt.format(date);
}
function eventDateHeading(start) {
  const key = dayKey.format(start);
  if (key === today) return el('h2','','Сегодня');
  if (key === tomorrow) return el('h2','','Завтра');
  const heading = el('h2','',dateFmt.format(start));
  heading.append(el('span','event-weekday',', ' + fullWeekday.format(start)));
  return heading;
}
function syncSelection() {
  for (const button of dates.querySelectorAll('.date')) {
    const active = button.dataset.date === selected;
    button.setAttribute('aria-pressed',String(active));
    if (active) dates.style.setProperty('--selection-x',button.offsetLeft+'px');
  }
  const previous = shortcuts.querySelector('[aria-pressed="true"]')?.id;
  const next = selected === today ? 'today' : selected === tomorrow ? 'tomorrow' : undefined;
  if (previous !== next) {
    shortcuts.classList.toggle('slide-selection', Boolean(previous && next));
    if (next) shortcuts.dataset.position = next;
  }
  for (const [id,key] of [['today',today],['tomorrow',tomorrow]]) {
    get(id).disabled = !groups.has(key);
    get(id).querySelector('small').hidden = !get(id).disabled;
    get(id).setAttribute('aria-pressed',String(key === selected));
  }
}
let dayScrollFrame = 0;
function cancelDayScroll() {
  cancelAnimationFrame(dayScrollFrame);
  dayScrollFrame = 0;
}
for (const type of ['wheel','touchstart','pointerdown','keydown']) {
  window.addEventListener(type,cancelDayScroll,{passive:true});
}
function dayScrollLine(section) {
  const top = touchLayout.matches ? content.getBoundingClientRect().top : 0;
  return top + parseFloat(getComputedStyle(section).scrollMarginTop);
}
function scrollToDay(section) {
  manualScroll = false;
  cancelDayScroll();
  const root = pageScroller();
  const start = root.scrollTop;
  const target = Math.max(0,start + section.getBoundingClientRect().top - dayScrollLine(section));
  while (rendered < days.length && root.scrollHeight - root.clientHeight < target) {
    appendThrough(rendered + 1);
  }
  const missing = target - (root.scrollHeight - root.clientHeight);
  if (missing > 0) {
    const footer = document.querySelector('footer');
    footer.style.paddingBottom = (parseFloat(getComputedStyle(footer).paddingBottom) + Math.ceil(missing))+'px';
  }
  const distance = Math.min(target,root.scrollHeight - root.clientHeight) - start;
  const duration = Math.min(650,280 + Math.abs(distance) * 0.1);
  let previousFrame, elapsed = 0;
  function move(progress) {
    root.scrollTo({top:start + distance * (1 - (1 - progress) ** 3),behavior:'instant'});
    lastScroll = pageScroller().scrollTop;
  }
  function frame(now) {
    // A slow paint of newly added cards should not skip most of the transition.
    elapsed += Math.min(32,now - (previousFrame ?? now));
    previousFrame = now;
    const progress = Math.min(1,elapsed / duration);
    move(progress);
    dayScrollFrame = progress < 1 ? requestAnimationFrame(frame) : 0;
  }
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(distance) < 1) move(1);
  else dayScrollFrame = requestAnimationFrame(frame);
}
function bindDay(button, key) {
  button.onclick = () => selectDay(key);
}
function selectDay(key) {
  const index = days.indexOf(key);
  if (index < 0) return;
  selected = key;
  appendThrough(index + 1);
  syncSelection();
  const day = dates.querySelector('[aria-pressed="true"]');
  dates.scrollLeft += day.getBoundingClientRect().left - dates.getBoundingClientRect().left
    - (dates.clientWidth - day.offsetWidth) / 2;
  scrollToDay(get('day-'+key));
}
function card(event) {
  const price = event.price == null ? '' : 'от ' + new Intl.NumberFormat('ru-RU').format(event.price) + ' ' + (event.currency === 'RUB' ? '₽' : event.currency);
  const start=new Date(event.start),day=groups.get(dayKey.format(start));
  const times=event.template==='сольный концерт'&&day
    ? [...new Set(day.filter(other=>other.id.split('-')[0]===event.id.split('-')[0]).map(other=>timeFmt.format(new Date(other.start))))].sort()
    : [timeFmt.format(start)];
  const article = eventCard({
    template:event.template||'', title:event.title, time:times.join(' · '),
    bindTicketLink:booking.bindTicketLink,
    caption:event.caption||[event.venue,price].filter(Boolean).join(' · '),
    siteFlow:event.siteFlow, webLayout:event.webLayouts?.site, fieldColors:event.fieldColors, photo:event.photo, ticketUrl:event.url, showId:event.id.split('-')[1], detailUrl:'/events/'+event.id
  });
  const item = el('div','event-list-item');
  const poster = el('div','event-poster');
  poster.append(article);
  const offsets = inwardCornerOffsets(8);
  posterOffsets.set(article,offsets);
  snow.then(effect => effect?.observe(poster, () => offsets));
  posterSizes.observe(article);
  const face = el('div','event-face');
  face.append(eventDateHeading(start),poster);
  item.append(face);
  return item;
}
const posterOffsets = new WeakMap();
const posterSizes = new ResizeObserver(entries=>{
  for (const {target,contentRect:{width,height}} of entries) {
    if (!width || !height) continue;
    const offsets = posterOffsets.get(target);
    const path = (inset,radius) => 'path("'+roundedShape(offsets,inset,radius,width,height)+'")';
    target.style.clipPath = path(0,8);
    if (target.dataset.layout==='night') {
      const stroke = height*4/210;
      target.style.setProperty('--night-inner-shape',path(stroke,Math.max(0,8-stroke)));
    }
  }
});
function renderImportantEvents(upcoming) {
  const rail = get('important-events'), seen = new Set(), fragment = document.createDocumentFragment();
  const ordered=upcoming.filter(event=>event.important).sort((a,b)=>(a.importantRank??Infinity)-(b.importantRank??Infinity));
  let featuredDay;
  let rimAngle = Math.random() * 360;
  for (const event of ordered) {
    const id = event.id.split('-')[0];
    if (seen.has(id)) continue;
    seen.add(id);
    const start = new Date(event.start), dateKey = dayKey.format(start);
    featuredDay ??= dateKey;
    const link = importantCard({template:event.template,title:event.title,dateLabel:dateFmt.format(start),
      dateKey,webLayout:event.webLayouts?.important,
      // A scaled iframe rounds its contents separately from the animated rim.
      importantFlow:seen.size===1 || event.importantFlow,photoUrl:event.photo,href:'/events/'+event.id,colorIndex:seen.size});
    link.style.setProperty('--story-gradient-angle',rimAngle+'deg');
    const icon = link.querySelector('.story-icon');
    snow.then(effect => effect?.observe(icon, () => storyOffsets(icon)));
    // Keep neighboring frames at least 60° apart, independent of scroll and shape.
    rimAngle = (rimAngle + 60 + Math.random() * 240) % 360;
    fragment.append(link);
  }
  rail.replaceChildren(fragment);
  get('important-section').hidden = !seen.size;
  updateStoryMotion();
  return featuredDay;
}
function updateStoryMotion() {
  const rail = storyRail.getBoundingClientRect();
  const motion = posterEdgeMotion.matches;
  const scrollTime = motion ? Math.max(0, storyRail.scrollLeft) * 20 : 0;
  // Read every position before changing any of the three clip paths per story.
  const cards = Array.from(storyRail.children, item => ({item, bounds:item.getBoundingClientRect()}));
  for (const {item, bounds} of cards) {
    const overlap = Math.min(bounds.right, rail.right) - Math.max(bounds.left, rail.left);
    if (overlap > 0) setStoryTime(item.querySelector('.story-icon'), scrollTime);
    if (!motion || !bounds.width || overlap >= bounds.width || overlap <= -bounds.width) {
      clearCardEdge(item);
      continue;
    }
    // Turn around the story's own centre. A rail-wide perspective pulls the
    // departing card back into view by tens of pixels on desktop.
    setCardEdge(item, {
      visible:Math.max(0, overlap / bounds.width), halfSize:bounds.width / 2,
      direction:bounds.left < rail.left ? -1 : 1
    });
  }
}
let storyFrame = 0, storyWheel;
let lastWheelLeft, wheelRemainder = 0;
function stopStoryWheel() {
  storyWheel = undefined;
  wheelRemainder = 0;
}
function queueStoryMotion() {
  if (storyFrame) return;
  storyFrame = requestAnimationFrame(now => {
    storyFrame = 0;
    if (storyWheel) {
      // Advance the row and its edge effects in the same frame.
      const step = storyWheel;
      step.elapsed += Math.min(32, Math.max(0, now - step.last));
      step.last = now;
      const t = Math.min(1, step.elapsed / 180);
      storyRail.scrollLeft = step.from + (step.to - step.from) * t * (2 - t);
      if (t < 1) queueStoryMotion();
      else stopStoryWheel();
    }
    updateStoryMotion();
  });
}
storyRail.addEventListener('pointerdown',stopStoryWheel);
storyRail.addEventListener('keydown',stopStoryWheel);
storyRail.addEventListener('wheel', event => {
  // Native horizontal gestures already carry the device's momentum.
  const {deltaMode, deltaX, deltaY} = event;
  if (!event.cancelable || event.ctrlKey || event.shiftKey || Math.abs(deltaX) >= Math.abs(deltaY)) {
    return stopStoryWheel();
  }
  const left = storyRail.scrollLeft;
  const maxLeft = storyRail.scrollWidth - storyRail.clientWidth;
  if (deltaY > 0 ? left >= maxLeft - 0.5 : left <= 0.5) {
    return stopStoryWheel();
  }
  const unit = deltaMode === WheelEvent.DOM_DELTA_PAGE ? storyRail.clientWidth
    : deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
  event.preventDefault();
  // Accumulate wheel notches, but reverse immediately from the visible position.
  if (storyWheel && (storyWheel.to - left) * deltaY < 0) stopStoryWheel();
  const distance = deltaY * unit;
  if (posterEdgeMotion.matches && (storyWheel || Math.abs(distance) >= 16)) {
    const to = Math.max(0, Math.min(maxLeft, (storyWheel?.to ?? left) + distance));
    storyWheel = {from:left, to, elapsed:0, last:storyWheel?.last ?? performance.now()};
    queueStoryMotion();
    return;
  }
  // Some engines round scrollLeft to whole pixels even for fine trackpad input.
  const delta = distance + (left === lastWheelLeft ? wheelRemainder : 0);
  const next = Math.max(0, Math.min(maxLeft, left + delta));
  storyRail.scrollLeft = Math.round(next * devicePixelRatio) / devicePixelRatio;
  lastWheelLeft = storyRail.scrollLeft;
  wheelRemainder = next - lastWheelLeft;
}, {passive:false});
storyRail.addEventListener('scroll',queueStoryMotion,{passive:true});
new ResizeObserver(() => {
  stopStoryWheel();
  queueStoryMotion();
}).observe(storyRail);
posterEdgeMotion.addEventListener('change',stopStoryWheel);
posterEdgeMotion.addEventListener('change',queueStoryMotion);
function render() {
  groups = new Map();
  for (const event of events) {
    const start = new Date(event.start), key = dayKey.format(start);
    if (start < Date.now()) continue;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(event);
  }
  days = [...groups.keys()].sort();
  const featuredDay = renderImportantEvents(days.flatMap(key => groups.get(key)));
  selected = days[0];
  rendered = 0;
  posterSizes.disconnect();
  list.replaceChildren();
  appendThrough(batch);
  calendar(featuredDay);
  syncSelection();
  status.hidden = days.length > 0;
  status.textContent = status.hidden ? '' : 'Пока нет ближайших мероприятий.';
}
function appendThrough(count) {
  const end = Math.min(days.length,count);
  if (end > rendered) {
    const fragment = document.createDocumentFragment();
    while (rendered < end) {
      const key = days[rendered++];
      for (const [index,event] of groups.get(key).entries()) {
        const item = card(event);
        item.dataset.day = key;
        if (index === 0) item.id = 'day-'+key;
        fragment.append(item);
      }
    }
    list.append(fragment);
    queueVisibilityUpdate();

  }
  list.classList.toggle('has-more',rendered < days.length);
}
let lastScroll = pageScroller().scrollTop;
function onPageScroll() {
  queueVisibilityUpdate();
  if (dayScrollFrame) return;
  const root = pageScroller();
  const movedDown = root.scrollTop > lastScroll;
  if (root.scrollTop === lastScroll) return;
  lastScroll = root.scrollTop;
  const bottom = touchLayout.matches ? calendarBar.getBoundingClientRect().top : innerHeight;
  if (movedDown && rendered < days.length && list.getBoundingClientRect().bottom <= bottom + 96) {
    appendThrough(rendered + batch);
  }
  const items = list.children;
  if (!items.length) return;
  const atBottom = root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
  let index = items.length - 1;
  if (!atBottom) {
    const threshold = dayScrollLine(items[0]) + 1;
    while (index > 0 && items[index].getBoundingClientRect().top > threshold) index--;
    // Dates can share a row. Keep the chosen date while that row is current.
    const rowTop = items[index].getBoundingClientRect().top;
    while (index > 0 && items[index].dataset.day !== selected &&
           Math.abs(items[index-1].getBoundingClientRect().top - rowTop) < 1) index--;
  }
  const key = items[index].dataset.day;
  if (selected !== key) {
    selected = key;
    syncSelection();
    const button = dates.querySelector('[aria-pressed="true"]');
    const box = button.getBoundingClientRect(), rail = dates.getBoundingClientRect();
    if (box.left < rail.left + get('prev').offsetWidth || box.right > rail.right - get('next').offsetWidth) {
      dates.scrollLeft += box.left - rail.left - (rail.width - box.width) / 2;
    }
  }
}
content.addEventListener('scroll',onPageScroll,{passive:true});
window.addEventListener('scroll',onPageScroll,{passive:true});
function updateArrows() {
  get('prev').hidden = dates.scrollLeft < 1;
  get('next').hidden = dates.scrollLeft + dates.clientWidth >= dates.scrollWidth - 1;

}
function scrollWeek(direction, origin) {
  const buttons = dates.querySelectorAll('.date');
  if (!buttons.length) return;
  const first = buttons[0].offsetLeft;
  let index = 0;
  while (index + 1 < buttons.length && buttons[index + 1].offsetLeft - first <= origin) index++;
  const next = index + direction * 7;
  let target = 0;
  if (next >= buttons.length) target = dates.scrollWidth;
  else if (next >= 0) target = origin + buttons[next].offsetLeft - buttons[index].offsetLeft;
  dates.scrollTo({left:target});
}
function bindCalendarArrow(button, direction) {
  let origin;
  button.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) return;
    if (!event.target.closest('.tap-switch')) event.preventDefault();
    origin = dates.scrollLeft;
    dates.classList.add('stop-momentum');
    dates.getBoundingClientRect();
    dates.scrollTo({left:origin,behavior:'instant'});
  }, {passive:false});
  button.addEventListener('touchend', event => {
    if (origin === undefined) return;
    if (event.target.closest('.tap-switch')) {
      dates.classList.remove('stop-momentum');
      return;
    }
    event.preventDefault();
    dates.classList.remove('stop-momentum');
    const touch = event.changedTouches[0];
    if (button.contains(document.elementFromPoint(touch.clientX,touch.clientY))) {
      navigator.vibrate?.(10);
      scrollWeek(direction,origin);
    }
    origin = undefined;
  }, {passive:false});
  button.ontouchcancel = () => {
    dates.classList.remove('stop-momentum');
    origin = undefined;
  };
  button.onpointerdown = event => {
    if (event.pointerType === 'touch' || !event.isPrimary || event.button !== 0) return;
    origin = dates.scrollLeft;
    dates.scrollTo({left:origin,behavior:'instant'});
  };
  button.onclick = event => {
    dates.classList.remove('stop-momentum');
    scrollWeek(direction,event.detail === 0 && !event.pointerType ? dates.scrollLeft : origin ?? dates.scrollLeft);
    origin = undefined;
  };
}
function calendar(featuredDay) {
  dates.replaceChildren();
  dates.scrollLeft = 0;
  let previousMonth, row;
  for (const key of days) {
    const date = new Date(key+'T12:00:00Z'), button = el('button','date');
    const monthKey = key.slice(0,7);
    if (monthKey !== previousMonth) {
      const group = el('div','calendar-month');
      row = el('div','month-days');
      group.append(el('span','month-name',month.format(date)),row);
      dates.append(group);
      previousMonth = monthKey;
    }
    button.dataset.date = key;
    const featured = key === featuredDay;
    if (featured) button.classList.add('featured');
    button.setAttribute('aria-label',dateLabel(key) + (featured ? ', главное событие' : ''));
    const name = weekday.format(date);
    const weekend = !featured && [6,0].includes(date.getUTCDay());
    button.append(el('b','',String(Number(key.slice(-2)))),el('small',weekend?'weekend':'',name));
    row.append(button);
    bindDay(button,key);
  }
  updateArrows();
}
async function load() {
  get('retry').hidden = true;
  status.hidden = true;
  get('events-loading').hidden = false;
  try {
    const response = await fetch('/api/events');
    if (!response.ok) throw Error();
    const data = await response.json();
    events = data.events;

    render();
  } catch {
    status.textContent = 'Не удалось загрузить афишу.';
    status.hidden = false;
    get('retry').hidden = false;
  } finally {
    get('events-loading').hidden = true;
  }
}
get('year').textContent = today.slice(0,4);
bindDay(get('today'),today);
bindDay(get('tomorrow'),tomorrow);
bindCalendarArrow(get('prev'),-1);
bindCalendarArrow(get('next'),1);
dates.onscroll = updateArrows;
window.addEventListener('resize',() => { updateArrows(); syncSelection(); });
const ticketSelector = '.event-buy[data-show-id]';
let hoverTimer;
function bookingEvent(ticket) {
  return events.find(item => item.id.split('-')[1] === ticket.dataset.showId);
}
function prepareTicket(ticket) {
  booking.prepareBooking?.(ticket.dataset.showId,bookingEvent(ticket));
}
list.addEventListener('pointerover', e => {
  const ticket = e.target.closest(ticketSelector);
  if (e.pointerType !== 'mouse' || !ticket || ticket.contains(e.relatedTarget)) return;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => prepareTicket(ticket),250);
});
list.addEventListener('pointerout', e => {
  const ticket = e.target.closest(ticketSelector);
  if (ticket && !ticket.contains(e.relatedTarget)) clearTimeout(hoverTimer);
});
list.addEventListener('focusin', e => {
  const ticket = e.target.closest(ticketSelector);
  if (ticket) prepareTicket(ticket);
});
list.addEventListener('click', event => {
  const ticket = event.target.closest('.event-buy[data-show-id]');
  if (!ticket || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  booking.openBooking(ticket.dataset.showId,bookingEvent(ticket));
});
get('retry').onclick = load;
load();
