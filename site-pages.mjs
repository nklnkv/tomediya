import {readFile} from 'node:fs/promises';

// Не берём домен из заголовков прокси или запроса.
const origin = 'https://tomediya.ru';
const homeTemplate = await readFile(new URL('./public/index.html', import.meta.url), 'utf8');
const eventTemplate = await readFile(new URL('./public/event.html', import.meta.url), 'utf8');
const zone = {timeZone:'Asia/Tomsk'};
const date = new Intl.DateTimeFormat('ru-RU', {...zone, day:'numeric', month:'long', year:'numeric'});
const time = new Intl.DateTimeFormat('ru-RU', {...zone, hour:'2-digit', minute:'2-digit', hourCycle:'h23'});

function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function fill(template, fields) {
  return template.replace(/{{(\w+)}}/g, (_, key) => fields[key]);
}

function metadata(path, title, description, schema) {
  const json = JSON.stringify({'@context':'https://schema.org', ...schema}).replaceAll('<', '\\u003c');
  return `<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<link rel="canonical" href="${origin}${path}">
<script type="application/ld+json">${json}</script>`;
}

export const robots = `User-agent: *
Allow: /
Sitemap: ${origin}/sitemap.xml
`;

// В кеше Qtickets могут оставаться уже начавшиеся сеансы, особенно при ошибке обновления.
export function upcoming(events, now = Date.now()) {
  return events.filter(event => /^\d+-\d+$/.test(event.id) && Date.parse(event.start) >= now);
}

export function sitemap(events) {
  const paths = ['/', ...events.map(event => '/events/' + event.id)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map(path => `  <url><loc>${origin}${path}</loc></url>`).join('\n')}
</urlset>\n`;
}

function when(event) {
  const start = new Date(event.start);
  return date.format(start) + ', ' + time.format(start);
}

export function homePage(events) {
  const head = metadata('/', 'Томедия — афиша стендапа в Томске и билеты',
    'Расписание стендап-клуба «Томедия» в Томске. Выберите дату, посмотрите описания шоу и купите билеты на ближайшие концерты.',
    {'@type':'WebSite', name:'Томедия', url:origin + '/', inLanguage:'ru'});
  // Карточки появляются при прокрутке. Полный список доступен и без JavaScript.
  const links = events.map(event =>
    `<li><a href="/events/${event.id}"><time datetime="${escape(event.start)}">${when(event)}</time> ${escape(event.title)}</a></li>`
  ).join('\n');
  const schedule = links
    ? `<details class="schedule-list"><summary>Все сеансы списком</summary><ul>${links}</ul></details>`
    : '<noscript>Пока нет ближайших мероприятий.</noscript>';
  return fill(homeTemplate, {head, schedule});
}

export function eventPage(event) {
  const path = '/events/' + event.id;
  const start = when(event);
  const title = event.title + ' — ' + start + ' в Томске | Томедия';
  const description = event.description || event.caption || '';
  const venue = [event.venue, 'Томск', event.address].filter(Boolean).join(', ');
  const price = event.price == null ? '' : 'Билеты от ' + event.price + ' ' + (event.currency === 'RUB' ? '₽' : event.currency);
  const info = [venue, price].filter(Boolean).join(' · ');
  const schema = {
    '@type':'Event', url:origin + path, name:event.title, startDate:event.start,
    description:description || undefined, image:event.poster || undefined,
    location:{'@type':'Place', name:event.venue, address:{
      '@type':'PostalAddress', streetAddress:event.address || undefined, addressLocality:'Томск', addressCountry:'RU'
    }},
    offers:price ? {'@type':'Offer', url:origin + path, price:event.price, priceCurrency:event.currency} : undefined
  };
  return fill(eventTemplate, {
    head:metadata(path, title, event.title + ', ' + start + '. ' + info + '.', schema),
    title:escape(event.title), start:escape(event.start), when:start, info:escape(info),
    description:escape(description), disclaimer:escape(event.disclaimer || ''),
    hideDisclaimer:event.disclaimer ? '' : 'hidden',
    tickets:event.url ? `<a href="${escape(event.url)}">Билеты на Qtickets</a>` : ''
  });
}

export function errorPage(status) {
  const message = status === 404 ? 'Этого сеанса больше нет в афише' : 'Афиша временно недоступна';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${message} — Томедия</title><link rel="stylesheet" href="/style.css"></head>
<body><main id="status"><h1>${message}</h1><a href="/">К расписанию Томедии</a></main></body></html>`;
}
