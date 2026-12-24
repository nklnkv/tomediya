import {clickLifetime,receiveVisit,shareVisit,visitFields} from './visit-transfer.js';

const counterId = 113839061;
const visits = new WeakMap();
const visitLifetime = 30 * 60_000;
const directCampaigns = new Map([
  ['717602071','search'],['solo_281711_717608926','search'],
  ['717602079','context'],['solo_281711_717602079','context']
]);
const visitKey = 'tm_visit_v1';
const publicSites = ['tomediya.ru','www.tomediya.ru'];
const ticketSites = ['qtickets.ru','www.qtickets.ru','tomediya.qtickets.ru','tomsk.qtickets.events'];
const utmKeys = ['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
const clickKeys = ['yclid','vk_click_id','gclid','fbclid'];
const tagged = url => [...clickKeys,...utmKeys,'custom'].some(key=>url.searchParams.has(key));
const valid = value => typeof value === 'string' && /^[1-9]\d{5,23}$/.test(value);

function tags(params, keys) {
  const values = {};
  for (const key of keys) {
    const value = params.get(key);
    // tm1_* is reserved for our checkout. Never import an identifier from a UTM field.
    if (params.getAll(key).length===1 && value && value.length <= 256 && !value.startsWith('tm1_')) values[key] = value;
  }
  return values;
}

function restore(previous) {
  if (previous?.click != null || previous?.vkClick != null) return visitFields(previous);
  if (!Number.isSafeInteger(previous?.expires) || previous.expires<=Date.now() ||
      previous.expires>Date.now()+visitLifetime) return null;
  const utm = tags(new URLSearchParams(previous.utm),utmKeys);
  return {utm,expires:previous.expires};
}

function save(win,visit) {
  try {
    win.sessionStorage.removeItem(visitKey);
    if (visit.click || visit.vkClick || Object.keys(visit.utm).length)
      win.sessionStorage.setItem(visitKey,JSON.stringify(visit));
  } catch { /* The current page still has its own in-memory copy. */ }
}

function landingQuery(win) {
  const query = new URLSearchParams(win.location.search);
  // Some anchor links receive the tracking parameters after the fragment.
  const fragment = /^#(?:events|dates)?[?&](.+)$/.exec(win.location.hash);
  if (fragment) for (const [k,v] of new URLSearchParams(fragment[1])) query.append(k,v);
  return query;
}

function source(win,query) {
  const utm = tags(query,utmKeys);
  const count = clickKeys.reduce((n,k)=>n+query.getAll(k).length,0);
  const incoming = count || utmKeys.some(key=>query.has(key));
  const unambiguous = count===1 && utmKeys.every(k=>query.getAll(k).length<=1) &&
    (!query.has('utm_source') || utm.utm_source);
  const marked = unambiguous && visitFields({
    click:query.get('yclid'),vkClick:query.get('vk_click_id'),utm,expires:Date.now()+clickLifetime
  });
  const fresh = marked || {utm,expires:Date.now()+visitLifetime};
  try {
    const referrer = win.document.referrer && new URL(win.document.referrer);
    const internal = !referrer || (referrer.protocol==='https:' && publicSites.includes(referrer.hostname));
    const previous = JSON.parse(win.sessionStorage.getItem(visitKey));
    if (internal && !incoming) {
      const current = restore(previous);
      if (current) return current;
    }
    // A reload cannot extend the lifetime of the same click.
    if (marked && previous?.click===marked.click && previous?.vkClick===marked.vkClick &&
        Number.isSafeInteger(previous?.expires))
      fresh.expires = Math.min(previous.expires,fresh.expires);
  } catch { /* Storage or referrer may be unavailable. */ }
  save(win,fresh);
  return fresh;
}

// The reporting API can omit URL parameters. Correlate this landing with the
// checkout marker via a visit parameter, without a second page hit or goal.
async function recordLanding(win,click) {
  try {
    const bytes = new TextEncoder().encode('tomediya:click:v1:'+click);
    const buffer = await win.crypto.subtle.digest('SHA-256',bytes);
    const key = Array.from(new Uint8Array(buffer),n=>n.toString(16).padStart(2,'0')).join('');
    win.ym(counterId,'params',{tm_click_v1:key});
  } catch { /* Optional evidence. A blocked counter must not prevent checkout. */ }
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
  if (params.vk_click_id && tagged(url)) return href;
  for (const [key,value] of Object.entries(params))
    if (!url.searchParams.get(key)) url.searchParams.set(key,value);
  return url.href;
}

// Only the public site may record visits. Never send a purchase from the widget.
export function startAttribution(win) {
  const {hostname,protocol} = win.location;
  if (protocol !== 'https:' || !publicSites.includes(hostname)) return () => ({});
  let waiting = win.location.hash?.startsWith('#tmv=');
  const transfer = waiting ? receiveVisit(win) : null;
  const query = landingQuery(win);
  let visit = source(win,query);
  const state = metrika(win);
  // Report only a tagged landing. An internal navigation is not a new click.
  if (!state.recorded && visit.click && visit.expires>Date.now() &&
      query.get('yclid')===visit.click) {
    state.recorded = true;
    recordLanding(win,visit.click);
  }
  if (win.location.pathname==='/')
    shareVisit(win,()=>visit);
  const received = transfer?.then(value=>{
    const incoming = visitFields(value);
    if (incoming && !win.location.search && !visit.click && !visit.vkClick && !Object.keys(visit.utm).length) {
      visit = incoming;
      save(win,visit);
    }
  }).catch(()=>{}).finally(()=>{waiting=false;});
  const identifier = () => visit.expires > Date.now() && visit.click ? 'tm1_y_'+visit.click : state.client;
  function params(href) {
    const url = trusted(href);
    const existing = url ? tags(url.searchParams,[...utmKeys,'custom']) : {};
    // Keep an existing partner's checkout intact. VK uses its native request
    // field, never the Yandex click marker or the UTM ad slot.
    const vk = visit.vkClick && visit.expires > Date.now();
    if (vk && href && (!url || tagged(url))) return existing;
    const values = {...(visit.expires > Date.now() ? visit.utm : {}),...existing};
    if (vk) {
      values.vk_click_id = visit.vkClick;
      values.utm_source ||= 'vk';
    }
    const tag = identifier();
    if (tag) {
      values.custom ||= tag;
      values.utm_source ||= 'tomediya';
      // Qtickets can return only UTM fields. On our own Direct landings the
      // ad ID remains on the original Metrika visit. Reserve checkout content
      // for the click marker. Never replace a ticket partner's parameters.
      const campaignType = directCampaigns.get(values.utm_campaign);
      const ad = /^([1-9]\d{5,23})(?:_(search|context))?$/.exec(values.utm_content);
      const direct = visit.click && tag==='tm1_y_'+visit.click &&
        values.utm_source==='yandex' && values.utm_medium==='cpc' &&
        campaignType && ad && (!ad[2] || ad[2]===campaignType);
      if (direct && !Object.keys(existing).length) values.utm_content = tag;
      else values.utm_content ||= tag;
    }
    return values;
  }
  params.pending = () => waiting || !identifier();
  params.ready = received ? received.then(()=>visit.click ? undefined : state.ready) : state.ready;
  return params;
}
