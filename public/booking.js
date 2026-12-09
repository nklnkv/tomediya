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
function createBooking(showId) {
  const template = document.createElement('template');
  template.innerHTML = `<dialog id="booking" aria-labelledby="booking-title"><div class="booking-bar"><h2 id="booking-title" tabindex="-1" autofocus>Покупка билетов</h2><button type="button" aria-label="Закрыть окно покупки">×</button></div>
<div class="booking-body"><div id="ticket-widget"></div>
<div class="booking-fallback"><div class="booking-placeholder" aria-hidden="true"><i></i><i></i></div><p role="status">Загружаем билеты…</p><a target="_blank" rel="noopener">Открыть в Qtickets</a></div></div></dialog>`;
  const dialog = template.content.firstElementChild;
  const container = dialog.querySelector('#ticket-widget');
  container.id = 'ticket-widget-' + showId;
  container.className = 'ticket-widget';
  const body = dialog.querySelector('.booking-body');
  const fallback = dialog.querySelector('.booking-fallback');
  const note = fallback.querySelector('p');
  fallback.querySelector('a').href = 'https://qtickets.ru/show/' + showId;
  dialog.querySelector('button').onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  document.body.append(dialog);
  dialog.showModal();
  const timer = setTimeout(() => {
    note.textContent = 'Загрузка занимает больше времени. Можно продолжить в Qtickets.';
  },12000);
  let instance, ready = false, failed = false;
  function onError() {
    clearTimeout(timer);
    failed = true;
    fallback.querySelector('.booking-placeholder').hidden = true;
    container.hidden = true;
    fallback.hidden = false;
    note.textContent = 'Не удалось загрузить билеты.';
  }
  function resize() {
    if (ready && body.clientWidth && body.clientHeight) instance?.resize(body.clientWidth,body.clientHeight);
  }
  const observer = new ResizeObserver(resize);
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

export function openBooking(showId) {
  if (active?.showId === showId && !active.failed) {
    active.dialog.showModal();
    return;
  }
  active?.dispose();
  active = createBooking(showId);
}
