import {eventCard, importantCard, setStoryTime, layouts} from './card.js';

const gallery = document.querySelector('main');
const params = new URLSearchParams(location.search);
const selected = params.get('template');
if (selected) document.body.classList.add('single-card');
const imported=params.get('imported');
const webLayout=imported?'/api/web-template?'+new URLSearchParams({key:imported,format:params.get('format')==='important'?'important':'site'}):undefined;
// Fetch inside the signed-in panel before displaying the isolated artwork.
let artworkHtml;
let flowRoot;
let fieldColors;
if (webLayout) {
  try {
    const response = await fetch(webLayout, {cache:'no-store'});
    if (!response.ok) throw Error(String(response.status));
    const markup = await response.text();
    const doc = new DOMParser().parseFromString(markup, 'text/html');
    if (!doc.querySelector('#card-art')) throw Error('Нет оформления');
    flowRoot=doc.querySelector('main[data-site-flow="1"]');
    if (params.get('format') === 'important') flowRoot = doc.querySelector('[data-photo-composition="group-four"]')?.closest('main');
    fieldColors = {};
    for (const field of doc.querySelectorAll('[data-field]')) {
      fieldColors[field.dataset.field] = field.style.color;
      if (!flowRoot && params.get('format') !== 'important') field.style.visibility = 'hidden';
    }
    const policy = doc.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";
    doc.head.prepend(policy);
    artworkHtml = '<!doctype html>' + doc.documentElement.outerHTML;
  } catch (error) {
    gallery.textContent = 'Не удалось загрузить оформление «' + imported + '» (' + error.message + ').';
    throw error;
  }
}
const photos = {best:'property1site.png', solo:'comedian.png'};
if (params.get('format')==='important') {
  document.body.classList.add('important-preview');
  const photo=photos[layouts[selected]];
  const card=importantCard({webLayout,artworkHtml,flowRoot,template:selected,title:params.get('title')||selected,dateLabel:'25 ноября',
    dateKey:'2026-11-25',photoUrl:photo && '/event-cards/'+photo});
  gallery.append(card);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const icon=card.querySelector('.story-icon');
  let animation;
  function tick(time){
    setStoryTime(icon,time);
    animation=requestAnimationFrame(tick);
  }
  function syncMotion(){
    cancelAnimationFrame(animation);
    if(reduced.matches) setStoryTime(icon,0);
    else if(!document.hidden) animation=requestAnimationFrame(tick);
  }
  reduced.addEventListener('change',syncMotion);
  document.addEventListener('visibilitychange',syncMotion);
  syncMotion();
} else for (const [template,variant] of Object.entries(selected ? {[selected]: layouts[selected] || 'basic'} : layouts)) {
  if (selected && template !== selected) continue;
  gallery.append(eventCard({
    template,webLayout,artworkHtml,fieldColors,flowRoot,
    title: flowRoot?.querySelector('[data-field="name"]')?.textContent || imported || params.get('title') || (variant === 'best' ? 'Бест оф зе бест' : variant === 'finger' ? 'Шоу #2' : template),
    caption: flowRoot ? (flowRoot.querySelector('[data-field="description"]')?.textContent || '') : 'Три опытных комика\nс лучшим материалом',
    time: flowRoot?.querySelector('[data-field="time"]')?.textContent || '20:00',
    photo: photos[variant] && '/event-cards/'+photos[variant],
    preview: true
  }));
}
