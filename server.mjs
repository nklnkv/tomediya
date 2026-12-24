import {robots, sitemap, upcoming, homePage, eventPage, errorPage} from './site-pages.mjs';
import {socialHead,createPreviewCache} from './opengraph.mjs';
import {eventPhotos} from './public/event-photos.js';
import {webDocument,webPolicy} from './web-template.mjs';
import http from 'node:http';
import https from 'node:https';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { normalize, createCache } from './lib.mjs';
import { loadCurrentEvents, stagingQticketsRead, readStagingQtickets } from './qtickets.mjs';
import {applyCardLibrary,loadCardLibrary} from './site-card-library.mjs';
import {groupKey,startAt} from './publisher/model.mjs';
import {readSchedule,scheduleFile} from './publisher/schedule-db.mjs';
import {templateDirectory,portraitDirectory,posterPhotoDirectory} from './card-data-paths.mjs';
import {join} from 'node:path';

const token = process.env.QTICKETS_TOKEN;
const refreshInterval = 5 * 60_000;
let cache = null, pending = null, refreshFailed = false;
let eventsRevision;
let webFiles=new Map(),previews=new Map();
const previewCache=createPreviewCache();
let cardLibrary, photoFiles = new Map();
let sourceEvents, libraryVersion, localRefresh;
async function readLibraryVersion() {
  const paths=[scheduleFile,scheduleFile+'-wal',join(templateDirectory(),'index.json'),portraitDirectory(),posterPhotoDirectory];
  return (await Promise.all(paths.map(async path=>{
    try {const s=await stat(path);return s.mtimeMs+':'+s.size;}
    catch(error){if(error.code==='ENOENT')return '-';throw error;}
  }))).join('|');
}
let preparedPhotos = new Map();
async function preparePhotos(cards, files, layouts, previews) {
  const next = new Map();
  async function prepare(file, solo) {
    const key = file + (solo ? ':portrait' : ':cover');
    let photo = next.get(key);
    if (!photo) {
      try {
        const {mtimeMs,size} = await stat(file);
        photo = preparedPhotos.get(key);
        if (!photo || photo.mtimeMs !== mtimeMs || photo.size !== size) {
          const bytes = await sharp(file).autoOrient().resize(solo
            ? {width:324, height:440, fit:'cover'}
            : {width:1280, withoutEnlargement:true}).webp({quality:82}).toBuffer();
          const url = '/event-photo/' + createHash('sha256').update(bytes).digest('hex') + '.webp';
          photo = {url, bytes, mtimeMs, size};
        }
        next.set(key,photo);
      } catch { return null; } // Keep the original URL if conversion fails.
    }
    files.set(photo.url,photo.bytes);
    return photo.url;
  }
  for(const card of cards){
    const file=files.get(card.photo);
    if(!file)continue;
    const solo=card.template==='сольный концерт';
    card.photo=await prepare(file,solo)??card.photo;
    // The wide banner needs the original framing, before the portrait crop for the feed.
    const banner=layouts.get(card.webLayouts.banner);
    const preview=previews.get(card.id);
    if(preview?.layout.html.includes('{{PHOTO}}'))preview.photo=await prepare(file,false);
    if(solo && banner?.layout.html.includes('{{PHOTO}}'))banner.photo=await prepare(file,false);
  }
  preparedPhotos = next;
}
function api(path) {
  if (stagingQticketsRead) return readStagingQtickets('/api/rest/v1/' + path);
  return new Promise((resolve, reject) => {
    const req = https.get(`https://qtickets.ru/api/rest/v1/${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, timeout: 15000
    }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', part => { body += part; if (body.length > 20000000) req.destroy(new Error('Ответ слишком большой')); });
      res.on('error', reject);
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`QTickets: HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(body)); } catch { reject(new Error('Некорректный ответ QTickets')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('QTickets не ответил вовремя')));
    req.on('error', reject);
  });
}
const previewSchedule = process.env.STAGING_SCHEDULE_PREVIEW === '1';
function stagingEvents(remote) {
  const events = new Map(remote.map(event => [event.id, {...event, url:null}]));
  for (const row of readSchedule().rows) {
    let start;
    try { start = startAt(row); } catch { continue; }
    const id = row.eventId && row.showId ? row.eventId + '-' + row.showId : '0-' + row.row;
    if (start < Date.now()) { events.delete(id); continue; }
    const published = events.get(id);
    events.set(id, {id, sessionGroup:row.eventId ? String(row.eventId) : 'draft:'+groupKey(row),
      title: row.name, description: row.description, disclaimer: row.disclaimer, start: new Date(start).toISOString(),
      venue: row.venue, address: row.address, poster: published?.poster ?? null, price: published?.price ?? null, currency: published?.currency || 'RUB', url: null });
  }
  return [...events.values()].sort((left, right) => left.start.localeCompare(right.start));
}
async function sync() {
  if (previewSchedule && !stagingQticketsRead) return updateCards([], await readLibraryVersion());
  if (!token && !stagingQticketsRead) throw new Error('Не настроен токен QTickets');
  const events=normalize(await loadCurrentEvents(api));
  await localRefresh;
  const version=await readLibraryVersion();
  return updateCards(events,version);
}
const digest = value => createHash('sha256').update(value).digest('hex');
const rendererVersion = digest(await readFile(new URL('./web-template.mjs', import.meta.url)));
function versionLayouts(cards, layouts, previews, photos) {
  const versions = new Map();
  for (const card of cards) {
    const preview=previews.get(card.id);
    if(preview?.layout.html.includes('{{PHOTO}}')&&!Buffer.isBuffer(photos.get(preview.photo)))previews.delete(card.id);
    const entries=Object.entries(card.webLayouts);
    if(previews.has(card.id))entries.push(['opengraph',null]);
    for (const [format,path] of entries) {
      const match = path?layouts.get(path):preview;
      if (!versions.has(match.layout)) versions.set(match.layout, digest(JSON.stringify(match.layout)));
      const start = new Date(card.start);
      const zone = {timeZone:'Asia/Tomsk'};
      match.values = {
        name:card.title, description:card.caption,
        date:start.toLocaleDateString('ru-RU',{...zone,day:'numeric',month:'long'}),
        time:match.times?.join(' и ') || start.toLocaleTimeString('ru-RU',{...zone,hour:'2-digit',minute:'2-digit'})
      };
      if(format==='opengraph'){
        // Reuse identical artwork for repeat shows. Imported layouts can include a schedule.
        const {name,description}=match.values;
        const fields=match.layout.usesSchedule===false?{name,description}:match.values;
        match.version=digest(JSON.stringify([rendererVersion,versions.get(match.layout),fields,match.photo]));
        match.photo=photos.get(match.photo);
        continue;
      }
      match.photo ??= card.photo;
      // Sandboxed frames need a self-contained photo on authenticated sites.
      match.embedPhoto = (format === 'banner' || (format === 'important' && !card.importantFlow)) && match.layout.html.includes('{{PHOTO}}');
      match.version = digest(JSON.stringify([rendererVersion,versions.get(match.layout),match.values,match.photo,match.embedPhoto]));
      card.webLayouts[format] = path + '?v=' + match.version;
    }
  }
}

async function updateCards(events,version) {
  const library=await loadCardLibrary().catch(()=>null);
  const visibleEvents = previewSchedule ? stagingEvents(events) : events;
  let decorated;
  try {
    decorated=applyCardLibrary(visibleEvents,library||cardLibrary);
    if(library){cardLibrary=library;libraryVersion=version;}
  } catch {
    decorated=applyCardLibrary(visibleEvents,cardLibrary);
  }
  await preparePhotos(decorated.cards,decorated.files,decorated.webFiles,decorated.previews);
  versionLayouts(decorated.cards,decorated.webFiles,decorated.previews,decorated.files);
  previews=decorated.previews;
  void previewCache.warm(previews.values()).catch(()=>console.warn('Превью будут созданы при запросе.'));
  photoFiles=decorated.files;
  webFiles=decorated.webFiles;
  sourceEvents=events;
  const revision = digest(JSON.stringify(decorated.cards));
  if (revision !== eventsRevision) {
    cache = { events: decorated.cards, updatedAt: new Date().toISOString() };
    eventsRevision = revision;
  }
  return cache;
}
async function refreshEvents() {
  pending = sync();
  try {
    await pending;
    refreshFailed = false;
  } catch {
    refreshFailed = true;
    console.warn('Не удалось обновить афишу. Повтор через 30 секунд.');
  } finally {
    pending = null;
    setTimeout(refreshEvents, refreshFailed ? 30_000 : refreshInterval).unref();
  }
}
async function getEvents() {
  if(cache && !pending){
    localRefresh ??= readLibraryVersion().then(version=>{
      if(version!==libraryVersion)return updateCards(sourceEvents,version);
    }).catch(()=>{}).finally(()=>{localRefresh=null;});
    await localRefresh;
  }
  if (cache) return refreshFailed ? { ...cache, stale:true } : cache;
  if (pending) return pending;
  throw new Error('Афиша пока недоступна');
}
// Схема зала: не чаще 2 запросов к partners API на сеанс за 30 с (после ошибки — повтор через 10 с).
const seatmapCache = createCache(30000, 10000);
function loadSeatmap(eventId, showId) {
  return seatmapCache(`${eventId}-${showId}`, async () => {
    const partnersToken = process.env.QTICKETS_PARTNERS_TOKEN;
    if (!partnersToken && !stagingQticketsRead) throw new Error('Missing partner token');
    const [map, offers] = await Promise.all(['seatmap','offers'].map(async method => {
      if (stagingQticketsRead) return readStagingQtickets(`/api/partners/v1/events/${method}/${eventId}/${showId}`);
      const response = await fetch(`https://qtickets.ru/api/partners/v1/events/${method}/${eventId}/${showId}`, { headers: { Authorization: `Bearer ${partnersToken}` }, signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Partner API unavailable');
      const data = await response.json();
      if (data.status === 'error') throw new Error('Partner API error');
      return data;
    }));
    return JSON.stringify({ seatmap: map.seatmap, offers: offers.offers, currency: offers.currency_id });
  });
}
const files = { '/app.js': ['app.js','text/javascript; charset=utf-8'], '/style.css': ['style.css','text/css; charset=utf-8'] };
files['/visit-transfer.js'] = ['visit-transfer.js','text/javascript; charset=utf-8'];
files['/attribution.js'] = ['attribution.js','text/javascript; charset=utf-8'];
files['/snow.js'] = ['snow.js','text/javascript; charset=utf-8'];
files['/snow-physics.js'] = ['snow-physics.js','text/javascript; charset=utf-8'];
Object.assign(files,{'/booking.js':['booking.js','text/javascript; charset=utf-8'],'/event.js':['event.js','text/javascript; charset=utf-8'],'/event.css':['event.css','text/css; charset=utf-8'],'/event-best.png':['event-best.png','image/png'],'/event-back.svg':['event-back.svg','image/svg+xml']});
files['/booking-wave.webp'] = ['booking-wave.webp','image/webp'];
files['/booking-close.svg'] = ['booking-close.svg','image/svg+xml'];
files['/event-photos.js'] = ['event-photos.js','text/javascript; charset=utf-8'];
for (const path of eventPhotos) files[path] = [path.slice(1),'image/webp'];
files['/event-hall.webp'] = ['event-hall.webp','image/webp'];
for (const name of ['tomediya', 'header-logo', 'return-icon', 'calendar-next', 'calendar-prev', 'event-caution']) {
  files['/' + name + '.svg'] = [name + '.svg', 'image/svg+xml'];
}
files['/MartianGrotesk.ttf'] = ['../assets/poster-templates/MartianGrotesk.ttf', 'font/ttf'];
files['/event-cards/'] = ['event-cards/index.html','text/html; charset=utf-8'];
const cardAssets = {
  'text/javascript; charset=utf-8': ['card.js','preview.js'],
  'text/css; charset=utf-8': ['cards.css'],
  'image/svg+xml': ['caterpillar.svg','cats.svg','champaigne.svg','finger.svg','stars.svg','stool.svg','friday.svg','ruler.svg'],
  'image/png': ['comedian.png','property1site.png','ruler.png']
};
for (const [mime,names] of Object.entries(cardAssets)) {
  for (const name of names) files['/event-cards/'+name] = ['event-cards/'+name,mime];
}
function sendCached(req, res, type, data) {
  const tag = '"' + digest(data) + '"';
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'private, no-cache');
  res.setHeader('ETag', tag);
  if (req.headers['if-none-match'] === tag) res.writeHead(304).end();
  else res.end(data);
}

function pageError(res, status) {
  res.setHeader('Cache-Control', 'no-store');
  if (status === 503) res.setHeader('Retry-After', '30');
  res.writeHead(status, {'Content-Type':'text/html; charset=utf-8'});
  res.end(errorPage(status));
}

http.createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' https://mc.yandex.ru https://cdn.qtickets.tech https://qtickets.ru https://qtickets.tech; connect-src 'self' https://mc.yandex.ru https://mc.yandex.com https://qtickets.ru https://*.qtickets.ru https://qtickets.tech https://*.qtickets.tech; frame-src 'self' https://qtickets.ru https://*.qtickets.ru https://qtickets.events https://*.qtickets.events https://qtickets.tech https://*.qtickets.tech; base-uri 'none'; frame-ancestors 'none'");
  // HEAD обрабатывается как GET; Node сам не отправляет тело в ответ на HEAD.
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  const url = new URL(req.url,'http://localhost');
  const path = url.pathname;
  // The upstream name (website:3000) may be shared by both gateways.
  const staging = previewSchedule || stagingQticketsRead || process.env.STAGING_SITE === '1' ||
    req.headers.host?.split(':')[0].toLowerCase() === 'stage.tomediya.ru';
  if (staging || path.startsWith('/api/') || path.startsWith('/event-layout/') || path === '/event-cards/') {
    res.setHeader('X-Robots-Tag', 'noindex');
  }
  if (path === '/robots.txt') {
    return sendCached(req, res, 'text/plain; charset=utf-8', staging ? 'User-agent: *\nDisallow: /\n' : robots);
  }
  const session = path.match(/^\/events\/(\d+-\d+)\/?$/);
  if (path === '/' || path === '/sitemap.xml' || session) {
    if (staging && path === '/sitemap.xml') return pageError(res, 404);
    if (session && path.endsWith('/')) {
      res.writeHead(308, {Location:path.slice(0, -1) + url.search});
      return res.end();
    }
    const current = await getEvents().catch(() => null);
    if (!current) return pageError(res, 503);
    const events = upcoming(current.events);
    if (path === '/sitemap.xml') {
      return sendCached(req, res, 'application/xml; charset=utf-8', sitemap(events));
    }
    const event = session && events.find(item => item.id === session[1]);
    if (session && !event) return pageError(res, current.stale ? 503 : 404);
    const origin = staging ? 'https://stage.tomediya.ru' : 'https://tomediya.ru';
    const html = event ? eventPage(event) : homePage(events);
    return sendCached(req, res, 'text/html; charset=utf-8', socialHead(html, origin, event, previews.get(event?.id)));
  }
  const image=/^\/opengraph\/(index|\d+-\d+)\.jpg$/.exec(path);
  if(image){
    try{
      const id=image[1];
      if(id!=='index'){
        const current=await getEvents();
        if(!current.events.some(e=>e.id===id)){res.writeHead(404);return res.end();}
      }
      const bytes=await previewCache.get(previews.get(id));
      res.writeHead(200,{'Content-Type':'image/jpeg','Content-Length':bytes.length,'Cache-Control':'public, max-age=3600'});
      return res.end(bytes);
    }catch{
      res.writeHead(503,{'Cache-Control':'no-store','Retry-After':'10'});
      return res.end();
    }
  }
  if(path.startsWith('/event-layout/')){
    const match=webFiles.get(path);
    const version=url.searchParams.get('v');
    if(!match){res.writeHead(404,{'Cache-Control':'no-store'});return res.end();}
    if(version !== null && version !== match.version){
      res.writeHead(302,{'Location':path+'?v='+match.version,'Cache-Control':'no-store'});
      return res.end();
    }
    let photo=match.photo;
    const format=path.split('/').at(-1);
    if(match.embedPhoto && photo){
      // A sandboxed thumbnail may not carry the preview site's login cookie on a nested request.
      const source=photoFiles.get(photo);
      if(Buffer.isBuffer(source))photo='data:image/webp;base64,'+source.toString('base64');
      else if(typeof source==='string'){
        const bytes=await readFile(source).catch(()=>null);
        photo=bytes?'data:image/png;base64,'+bytes.toString('base64'):null;
      }
    }
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':webPolicy,'Cache-Control':version && !(match.embedPhoto && typeof photoFiles.get(match.photo)==='string') ? 'private, max-age=31536000, immutable' : 'private, no-cache'});
    return res.end(webDocument(match.layout,match.values,photo,format));
  }
  if(photoFiles.has(path)){
    const prepared = photoFiles.get(path);
    if (Buffer.isBuffer(prepared)) {
      res.setHeader('Content-Type','image/webp');
      res.setHeader('Content-Length',prepared.length);
      res.setHeader('Cache-Control','public, max-age=31536000, immutable');
      res.end(prepared);
      return;
    }
    try {const bytes=await readFile(photoFiles.get(path));res.setHeader('Content-Type','image/png');res.end(bytes);}
    catch {res.writeHead(404);res.end();}
    return;
  }
  const mapMatch = path.match(/^\/api\/seatmap\/(\d+)-(\d+)$/);
  if (mapMatch) {
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    try {
      const current = await getEvents();
      if (!current.events.some(e => e.id === `${mapMatch[1]}-${mapMatch[2]}`)) { res.writeHead(404); return res.end('{}'); }
      res.end(await loadSeatmap(mapMatch[1], mapMatch[2]));
    } catch { res.writeHead(503); res.end(JSON.stringify({error:'Не удалось загрузить схему. Попробуйте позже.'})); }
    return;
  }
  if (path === '/api/events') {
    res.setHeader('Content-Type','application/json; charset=utf-8');
    res.setHeader('Cache-Control','no-store');
    try {
      const current=await getEvents();
      res.setHeader('Cache-Control','private, no-cache');
      const tag='"'+current.updatedAt+(current.stale?'-stale':'')+'"';
      res.setHeader('ETag',tag);
      if(req.headers['if-none-match']===tag){res.writeHead(304);res.end();}
      else res.end(JSON.stringify(current));
    }
    catch { res.writeHead(503); res.end(JSON.stringify({error:'Не удалось загрузить афишу. Попробуйте чуть позже.'})); }
    return;
  }
  const file = files[path];
  if (!file) { res.writeHead(404); return res.end('Не найдено'); }
  try {
    const data = await readFile(new URL(`./public/${file[0]}`,import.meta.url));
    sendCached(req, res, file[1], data);
  }
  catch { res.writeHead(500); res.end('Ошибка сервера'); }
}).listen(Number(process.env.PORT || 3000),process.env.HOST || '127.0.0.1', () => {
  console.log(`Афиша: http://localhost:${process.env.PORT || 3000}`);
  void refreshEvents();
});
