import {startAttribution,ticketLink} from '/attribution.js';
const attribution = startAttribution(window);

// Modified clicks, keyboard navigation and the context menu bypass the dialog.
export function bindTicketLink(link,href,source=href) {
  const update = () => { link.href = ticketLink(href,attribution(source)); };
  update();
  attribution.ready?.then(update);
  for (const type of ['pointerdown','contextmenu','click','auxclick']) link.addEventListener(type,update);
}

// Both public pages load this module, including when tickets open in a dialog.
const tapControls = 'button, a.ticket-button[href], a.detail-back[href], .booking-fallback a[href]';
if (typeof navigator.vibrate === 'function') {
  document.addEventListener('click', event => {
    const control = event.target.closest?.(tapControls);
    if (event.isTrusted && control && !control.matches(':disabled,[aria-disabled="true"]')) navigator.vibrate(10);
  }, true);
} else if (navigator.maxTouchPoints && 'switch' in document.createElement('input')) {
  function addSwitch(control) {
    if (control.querySelector('.tap-switch')) return;
    const label = document.createElement('label');
    label.className = 'tap-switch';
    label.setAttribute('aria-hidden','true');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.switch = true;
    input.hidden = true;
    label.append(input);
    label.addEventListener('click', event => {
      event.stopPropagation();
      if (control.matches(':disabled,[aria-disabled="true"]')) event.preventDefault();
    });
    input.onchange = () => control.click();
    if (getComputedStyle(control).position === 'static') control.style.position = 'relative';
    control.append(label);
  }
  function bindControls(root) {
    if (root.matches(tapControls)) addSwitch(root);
    root.querySelectorAll(tapControls).forEach(addSwitch);
  }
  bindControls(document.body);
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) if (node.nodeType === 1) bindControls(node);
    }
  }).observe(document.body,{childList:true,subtree:true});
}

let sdkPromise;
function loadWidget() {
  if (!sdkPromise) {
    sdkPromise = new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.qtickets.tech/openapi.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    }).catch(error => { sdkPromise = undefined; throw error; });
  }
  return sdkPromise;
}

let active;
function createBooking(showId,event,prepareOnly) {
  const template = document.createElement('template');
  template.innerHTML = `<dialog id="booking" aria-labelledby="booking-title"><div class="booking-bar"><h2 id="booking-title" tabindex="-1" autofocus><span class="booking-name"></span></h2><time class="booking-date"></time><button type="button" aria-label="Закрыть окно покупки">×</button></div>
<div class="booking-body"><div id="ticket-widget"></div>
<div class="booking-fallback"><p role="status">Загружаем билеты…</p><a target="_blank" rel="noopener">Открыть в Qtickets</a><div class="booking-loader"><div class="booking-wave" aria-hidden="true"></div><p>Если схема зала не загружается,<br>вы можете перейти на <a target="_blank" rel="noopener">страницу покупки билетного сервиса Qtickets</a></p></div></div></div></dialog>`;
  const dialog = template.content.firstElementChild;
  dialog.querySelector('.booking-name').textContent = event?.title || 'Покупка билетов';
  if (event?.start) {
    const date = dialog.querySelector('.booking-date');
    date.dateTime = event.start;
    const start = new Date(event.start), zone = {timeZone:'Asia/Tomsk'};
    date.textContent = start.toLocaleDateString('ru-RU',{...zone,day:'numeric',month:'long'}) + ', ' +
      start.toLocaleTimeString('ru-RU',{...zone,hour:'2-digit',minute:'2-digit'});
  }
  const container = dialog.querySelector('#ticket-widget');
  container.id = 'ticket-widget-' + showId;
  container.className = 'ticket-widget';
  const body = dialog.querySelector('.booking-body');
  const fallback = dialog.querySelector('.booking-fallback');
  const note = fallback.querySelector('p');
  for (const link of fallback.querySelectorAll('a'))
    bindTicketLink(link,'https://qtickets.ru/show/'+showId,event?.url);
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  if (prepareOnly) {
    dialog.classList.add('booking-preparing');
    dialog.inert = true;
  }
  document.body.append(dialog);
  // The checkout fields live in Qtickets' cross-origin iframe. iOS Safari uses
  // the top-level viewport's maximum scale when deciding whether to zoom on focus.
  const ios = /iP(?:hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const viewport = ios && document.querySelector('meta[name="viewport"]');
  let originalViewport;
  function show() {
    if (viewport && originalViewport === undefined) {
      originalViewport = viewport.content;
      viewport.content = originalViewport + ',maximum-scale=1';
    }
    dialog.classList.remove('booking-preparing');
    dialog.inert = false;
    dialog.showModal();
  }
  function restoreViewport() {
    if (originalViewport === undefined) return;
    viewport.content = originalViewport;
    originalViewport = undefined;
  }
  dialog.addEventListener('close', () => { if (!dialog.open) restoreViewport(); });
  if (!prepareOnly) show();
  const timer = setTimeout(() => {
    note.textContent = 'Загрузка занимает больше времени. Можно продолжить в Qtickets.';
  },12000);
  let instance, preparedTags, ready = false, failed = false;
  function onError() {
    clearTimeout(timer);
    failed = true;
    fallback.classList.add('booking-error');
    container.hidden = true;
    fallback.hidden = false;
    note.textContent = 'Не удалось загрузить билеты.';
  }
  function resize() {
    if (ready && body.clientWidth && body.clientHeight) instance?.resize(body.clientWidth,body.clientHeight);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(body);
  // The dialog and direct links already work. Wait briefly for a late ClientID
  // alongside loading the SDK, without ever reloading a customer's active cart.
  const marker = attribution.pending?.()
    ? Promise.race([attribution.ready,new Promise(resolve=>setTimeout(resolve,1000))])
    : undefined;
  Promise.all([loadWidget(),marker]).then(() => {
    if (!dialog.isConnected) return;
    if (prepareOnly) preparedTags = JSON.stringify(attribution(event?.url));
    instance = new window.qTickets({element:container.id,request:{
      ...attribution(event?.url),show_id:Number(showId),height:body.clientHeight || window.innerHeight,
      background:'#F0EEE3',base_color:'#181819',hide_header:1,hide_poster:1
    },handlers:{complete:()=>{
      clearTimeout(timer);
      ready = true;
      fallback.hidden = true;
      requestAnimationFrame(resize);
    },error:onError}});
  }).catch(onError);
  return {showId, show, get stale(){
    return preparedTags !== undefined && preparedTags !== JSON.stringify(attribution(event?.url));
  }, get failed(){return failed;}, dispose(){
    clearTimeout(timer);
    restoreViewport();
    observer.disconnect();
    instance?.destroy?.();
    dialog.remove();
  }};
}

// Keep at most one speculative widget. A clicked widget belongs to the customer
// and must never be replaced by hovering over another ticket button.
const warmLifetime = 30_000;
let expiryTimer;
let preparedAt;
export function prepareBooking(showId,event) {
  if (!showId || !event || document.hidden || navigator.connection?.saveData) return;
  if (active && (preparedAt === undefined || active.showId === showId)) return;
  if (attribution.pending?.()) {
    // Do not cache an untagged iframe while getClientID is in flight.
    loadWidget().catch(()=>{});
    return;
  }
  clearTimeout(expiryTimer);
  active?.dispose();
  active = createBooking(showId,event,true);
  preparedAt = performance.now();
  expiryTimer = setTimeout(() => {
    active.dispose();
    active = undefined;
    preparedAt = undefined;
  }, warmLifetime);
}

export function openBooking(showId,event) {
  clearTimeout(expiryTimer);
  const expired = preparedAt !== undefined && (performance.now() - preparedAt >= warmLifetime || active?.stale);
  preparedAt = undefined;
  if (active?.showId === showId && !active.failed && !expired) {
    active.show();
    return;
  }
  active?.dispose();
  active = createBooking(showId,event,false);
}
