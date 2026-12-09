import {importantArtwork} from '/event-cards/card.js';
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
  template.innerHTML = `<dialog id="booking" aria-labelledby="booking-title"><div class="booking-bar"><h2 id="booking-title" tabindex="-1" autofocus><span class="booking-generic">Покупка билетов</span><span class="booking-name"></span></h2><time class="booking-date"></time><button type="button" aria-label="Закрыть окно покупки">×</button></div>
<div class="booking-cover" aria-hidden="true" inert></div><div class="booking-body"><div id="ticket-widget"></div>
<div class="booking-fallback"><div class="booking-placeholder" aria-hidden="true"><i></i><i></i></div><p role="status">Загружаем билеты…</p><a target="_blank" rel="noopener">Открыть в Qtickets</a><div class="booking-desktop-loader"><div class="booking-wave" aria-hidden="true"></div><p>Если схема зала не загружается,<br>вы можете перейти на <a target="_blank" rel="noopener">страницу покупки билетного сервиса Qtickets</a></p></div></div></div></dialog>`;
  const dialog = template.content.firstElementChild;
  dialog.querySelector('.booking-name').textContent = event?.title || 'Покупка билетов';
  if (event?.start) {
    const date = dialog.querySelector('.booking-date');
    date.dateTime = event.start;
    const start = new Date(event.start), zone = {timeZone:'Asia/Tomsk'};
    date.textContent = start.toLocaleDateString('ru-RU',{...zone,day:'numeric',month:'long'}) + ', ' +
      start.toLocaleTimeString('ru-RU',{...zone,hour:'2-digit',minute:'2-digit'});
  }
  const cover = dialog.querySelector('.booking-cover');
  if (event) {
    cover.append(importantArtwork({template:event.template, photoUrl:event.photo,
      webLayout:event.webLayouts?.important, importantFlow:event.importantFlow}));
  }
  const container = dialog.querySelector('#ticket-widget');
  container.id = 'ticket-widget-' + showId;
  container.className = 'ticket-widget';
  const body = dialog.querySelector('.booking-body');
  const fallback = dialog.querySelector('.booking-fallback');
  const note = fallback.querySelector('p');
  for (const link of fallback.querySelectorAll('a')) link.href = 'https://qtickets.ru/show/' + showId;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  if (prepareOnly) {
    dialog.classList.add('booking-preparing');
    dialog.inert = true;
  }
  document.body.append(dialog);
  if (!prepareOnly) dialog.showModal();
  const timer = setTimeout(() => {
    note.textContent = 'Загрузка занимает больше времени. Можно продолжить в Qtickets.';
  },12000);
  let instance, ready = false, failed = false;
  function onError() {
    clearTimeout(timer);
    failed = true;
    fallback.classList.add('booking-error');
    fallback.querySelector('.booking-placeholder').hidden = true;
    container.hidden = true;
    fallback.hidden = false;
    note.textContent = 'Не удалось загрузить билеты.';
  }
  function resize() {
    if (ready && body.clientWidth && body.clientHeight) instance?.resize(body.clientWidth,body.clientHeight);
  }
  const observer = new ResizeObserver(entries => {
    for (const entry of entries) {
      if (entry.target === cover && entry.contentRect.width) {
        cover.style.setProperty('--cover-scale',entry.contentRect.width / 112);
      } else if (entry.target === body) resize();
    }
  });
  observer.observe(cover);
  observer.observe(body);
  loadWidget().then(() => {
    if (!dialog.isConnected) return;
    instance = new window.qTickets({element:container.id,request:{
      show_id:Number(showId),height:body.clientHeight || window.innerHeight,
      background:'#F0EEE3',base_color:'#181819',hide_header:1,hide_poster:1
    },handlers:{complete:()=>{
      clearTimeout(timer);
      ready = true;
      fallback.hidden = true;
      requestAnimationFrame(resize);
    },error:onError}});
  }).catch(onError);
  return {showId, dialog, get failed(){return failed;}, dispose(){
    clearTimeout(timer);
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
  const expired = preparedAt !== undefined && performance.now() - preparedAt >= warmLifetime;
  preparedAt = undefined;
  if (active?.showId === showId && !active.failed && !expired) {
    active.dialog.classList.remove('booking-preparing');
    active.dialog.inert = false;
    active.dialog.showModal();
    return;
  }
  active?.dispose();
  active = createBooking(showId,event,false);
}
