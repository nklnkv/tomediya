const counterId = 113839061;
const visits = new WeakMap();
const visitLifetime = 30 * 60_000;
const visitKey = 'tm_visit_v1';
const publicSites = ['tomediya.ru','www.tomediya.ru'];
const ticketSites = ['qtickets.ru','www.qtickets.ru','tomediya.qtickets.ru','tomsk.qtickets.events'];
const utmKeys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
const valid = value => typeof value === 'string' && /^\d{6,24}$/.test(value);

function tags(params, keys) {
  const values = {};
  for (const key of keys) {
    const value = params.get(key);
    // tm1_* is reserved for our checkout. Never import an identifier from a UTM field.
    if (value && value.length <= 256 && !value.startsWith('tm1_')) values[key] = value;
  }
  return values;
}

function source(win) {
  const query = new URLSearchParams(win.location.search);
  const clicks = query.getAll('yclid');
  const click = clicks.length === 1 && valid(clicks[0]) ? clicks[0] : null;
  const utm = tags(query,utmKeys);
  const fresh = {click,utm,expires:Date.now()+visitLifetime};
  let incoming = clicks.length || utmKeys.some(key=>query.has(key)) || query.has('gclid');
  try {
    if (win.document.referrer && !publicSites.includes(new URL(win.document.referrer).hostname))
      incoming = true;
    const store = win.sessionStorage;
    if (incoming) {
      store.removeItem(visitKey);
      if (click || Object.keys(utm).length) store.setItem(visitKey,JSON.stringify(fresh));
    } else {
      const previous = JSON.parse(store.getItem(visitKey));
      if (previous?.expires > Date.now() && previous.expires <= fresh.expires)
        return {click:valid(previous.click) ? previous.click : null,
          utm:tags(new URLSearchParams(previous.utm),utmKeys),expires:previous.expires};
      store.removeItem(visitKey);
    }
  } catch { /* Storage can be disabled. Keep this page's parameters in memory. */ }
  return fresh;
}

function metrika(win) {
  if (visits.has(win)) return visits.get(win);
  let resolve;
  const state = {ready:new Promise(done=>{resolve=done;})};
  visits.set(win,state);
  try {
    if (!win.ym) {
      const ym = win.ym = function(...args) { (ym.a ||= []).push(args); };
      ym.l = Date.now();
      const script = win.document.createElement('script');
      script.async = true;
      script.src = 'https://mc.yandex.ru/metrika/tag.js';
      script.onerror = resolve;
      win.document.head.append(script);
    }
    const queued = win.ym.a?.some?.(args=>Number(args[0])===counterId && args[1]==='init');
    if (!queued && !win['yaCounter'+counterId] &&
        !win.Ya?.Metrika2?.counters?.()?.some(c=>Number(c.id)===counterId))
      win.ym(counterId,'init',{clickmap:true,trackLinks:true,accurateTrackBounce:true});
    win.ym(counterId,'getClientID',id=>{
      if (valid(id)) state.client = 'tm1_c_'+id;
      resolve();
    });
  } catch { resolve(); }
  return state;
}

function trusted(href) {
  try {
    const url = new URL(href);
    if (url.protocol==='https:' && !url.port && !url.username && !url.password &&
        ticketSites.includes(url.hostname)) return url;
  } catch { /* Leave an unknown link untouched. */ }
}

export function ticketLink(href,params) {
  const url = trusted(href);
  if (!url) return href;
  for (const [key,value] of Object.entries(params))
    if (!url.searchParams.get(key)) url.searchParams.set(key,value);
  return url.href;
}

// Only the public site may record visits. Never send a purchase from the widget.
export function startAttribution(win) {
  const {hostname,protocol} = win.location;
  if (protocol !== 'https:' || !publicSites.includes(hostname)) return () => ({});
  const visit = source(win);
  const state = metrika(win);
  const identifier = () => visit.expires > Date.now() && visit.click ? 'tm1_y_'+visit.click : state.client;
  function params(href) {
    const url = trusted(href);
    const existing = url ? tags(url.searchParams,[...utmKeys,'custom']) : {};
    const values = {...(visit.expires > Date.now() ? visit.utm : {}),...existing};
    const tag = identifier();
    if (tag) {
      values.custom ||= tag;
      values.utm_source ||= 'tomediya';
      values.utm_content ||= tag;
    }
    return values;
  }
  params.pending = () => !identifier();
  params.ready = state.ready;
  return params;
}
