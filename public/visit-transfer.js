// A noopener tab cannot inherit sessionStorage. Arrange a short-lived, single-use
// handoff with the live tab that opened this particular event. No shared storage.
const publishers = new WeakSet();
const eventPage = /^\/events\/\d+-\d+$/;
const fragment = /^#tmv=([a-f0-9]{32})$/;
const allowed = url => ['https://tomediya.ru','https://www.tomediya.ru'].includes(url.origin)
  && !url.username && !url.password;
const channelName = (path,key) => 'tm-visit:' + path + ':' + key;
const randomKey = win => Array.from(win.crypto.getRandomValues(new Uint8Array(16)),
  byte=>byte.toString(16).padStart(2,'0')).join('');

export const clickLifetime = 2 * 60 * 60_000;
const validVkClick = value => typeof value === 'string' &&
  /^[A-Za-z0-9._~-]{6,512}$/.test(value) && /[A-Za-z0-9]/.test(value) && !value.startsWith('tm1_');

// Use the same validation for sessionStorage and cross-tab messages. A click
// belongs to exactly one network. Never pass ClientID across this channel.
export function visitFields(visit) {
  const now = Date.now();
  if (!Number.isSafeInteger(visit?.expires) || visit.expires <= now ||
      visit.expires > now + clickLifetime) return null;
  const vk = visit.vkClick != null;
  if (vk) {
    if (visit.click != null || !validVkClick(visit.vkClick)) return null;
  } else if (typeof visit.click !== 'string' || !/^[1-9]\d{5,23}$/.test(visit.click)) return null;
  const utm = {};
  for (const key of ['utm_source','utm_medium','utm_campaign','utm_content','utm_term']) {
    const value = visit.utm?.[key];
    if (typeof value === 'string' && value && value.length <= 256 && !value.startsWith('tm1_'))
      utm[key] = value;
  }
  if (visit.utm?.utm_source != null &&
      !(vk ? ['vk'] : ['yandex','direct','ya_direct']).includes(utm.utm_source?.toLowerCase())) return null;
  const marker = vk ? {vkClick:visit.vkClick} : {click:visit.click};
  return {...marker,utm,expires:visit.expires};
}

function destination(event) {
  if (!event.isTrusted || event.defaultPrevented) return;
  const link = event.target.closest('a[href]');
  if (event.type === 'contextmenu' || event.type === 'auxclick' && event.button === 1)
    return link;
  if (event.type !== 'click' || event.button !== 0) return;
  if (link) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || link.target === '_blank') return link;
  } else if ((event.ctrlKey || event.metaKey) && !event.target.closest('.event-caption,.event-clock')) {
    // card.js opens the title link from a click on the rest of the card.
    return event.target.closest('.event-card.has-detail')?.querySelector('a.event-title-link');
  }
}

export function shareVisit(win,readVisit) {
  let page;
  try {
    page = new URL(win.location.href);
    if (!allowed(page) || page.pathname !== '/' || publishers.has(win) ||
        !win.BroadcastChannel || !win.crypto?.getRandomValues) return;
  } catch { return; }
  publishers.add(win);
  const pending = new Set();
  win.addEventListener('pagehide',()=>{ for (const close of pending) close(); });
  function offer(event) {
    let channel, timer;
    function close() {
      pending.delete(close);
      win.clearTimeout(timer);
      channel?.close();
    }
    try {
      const link = destination(event);
      if (!link || link.hasAttribute('download')) return;
      const url = new URL(link.href);
      if (!allowed(url) || url.origin !== page.origin || !eventPage.test(url.pathname) ||
          url.search || url.hash) return;
      const visit = visitFields(readVisit());
      if (!visit) return;
      const token = randomKey(win);
      const deadline = Math.min(visit.expires,Date.now()+45_000);
      channel = new win.BroadcastChannel(channelName(url.pathname,token));
      pending.add(close);
      timer = win.setTimeout(close,deadline-Date.now());
      channel.onmessage = ({data})=>{
        if (typeof data !== 'string' || !/^[a-f0-9]{32}$/.test(data) || !pending.has(close)) return;
        close();
        let reply;
        try {
          const current = visitFields(readVisit());
          if (Date.now() >= deadline || !current || current.click !== visit.click ||
              current.vkClick !== visit.vkClick) return;
          // Only the first receiver's private return channel gets the visit.
          reply = new win.BroadcastChannel(channelName(url.pathname,token + ':' + data));
          reply.postMessage(visit);
        } catch { /* Leave checkout available if messaging is blocked. */ }
        finally { reply?.close(); }
      };
      const original = link.getAttribute('href');
      url.hash = 'tmv=' + token;
      link.href = url.href;
      // The native action and card.js both read href during this event.
      win.setTimeout(()=>{
        if (link.href === url.href) link.setAttribute('href',original);
      },0);
    } catch { close(); }
  }
  for (const type of ['click','auxclick','contextmenu'])
    win.document.addEventListener(type,offer,true);
}

export async function receiveVisit(win) {
  let url, token;
  try {
    url = new URL(win.location.href);
    token = fragment.exec(url.hash)?.[1];
    if (!token || !allowed(url) || !eventPage.test(url.pathname)) return null;
    // Strip our fragment synchronously, before the counter reads the landing URL.
    win.history.replaceState(win.history.state,'',url.pathname + url.search);
    const referrer = new URL(win.document.referrer);
    if (url.search || !allowed(referrer) || referrer.origin !== url.origin ||
        referrer.pathname !== '/') return null;
  } catch { return null; }
  return new Promise(resolve=>{
    let request, reply, timer;
    function finish(visit) {
      win.clearTimeout(timer);
      request?.close();
      reply?.close();
      resolve(visit);
    }
    try {
      const key = randomKey(win);
      request = new win.BroadcastChannel(channelName(url.pathname,token));
      reply = new win.BroadcastChannel(channelName(url.pathname,token + ':' + key));
      reply.onmessage = ({data})=>finish(visitFields(data));
      timer = win.setTimeout(()=>finish(null),900);
      request.postMessage(key);
    } catch { finish(null); }
  });
}
