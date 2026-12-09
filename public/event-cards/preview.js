import {eventCard, importantCard, layouts} from './card.js';

const gallery = document.querySelector('main');
const params = new URLSearchParams(location.search);
const selected = params.get('template');
if (selected) document.body.classList.add('single-card');
const imported=params.get('imported');
const webLayout=imported?'/api/web-template?'+new URLSearchParams({key:imported,format:params.get('format')==='important'?'important':'site'}):undefined;
const photos = {best:'property1site.png', solo:'comedian.png'};
if (params.get('format')==='important') {
  document.body.classList.add('important-preview');
  const photo=photos[layouts[selected]];
  const card=importantCard({webLayout,template:selected,title:params.get('title')||selected,dateLabel:'25 ноября',
    dateKey:'2026-11-25',photoUrl:photo && '/event-cards/'+photo});
  gallery.append(card);
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function syncMotion(){
    for (const animation of card.getAnimations({subtree:true})) {
      if (document.hidden||reduced.matches) animation.pause(); else animation.play();
    }
  }
  reduced.addEventListener('change',syncMotion);
  document.addEventListener('visibilitychange',syncMotion);
  syncMotion();
} else for (const [template,variant] of Object.entries(selected ? {[selected]: layouts[selected] || 'basic'} : layouts)) {
  if (selected && template !== selected) continue;
  gallery.append(eventCard({
    template,webLayout,
    title: imported || (variant === 'best' ? 'Бест оф зе бест' : variant === 'finger' ? 'Шоу #2' : template),
    caption: 'Три опытных комика\nс лучшим материалом',
    time: '20:00',
    photo: photos[variant] && '/event-cards/'+photos[variant],
    preview: true
  }));
}
