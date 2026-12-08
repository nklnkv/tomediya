import {eventCard, layouts} from './card.js';

const gallery = document.querySelector('main');
const selected = new URLSearchParams(location.search).get('template');
if (selected) document.body.classList.add('single-card');
for (const [template,variant] of Object.entries(layouts)) {
  if (selected && template !== selected) continue;
  const photos = {best:'property1site.png', solo:'comedian.png'};
  gallery.append(eventCard({
    template,
    title: variant === 'best' ? 'Бест оф зе бест' : variant === 'finger' ? 'Шоу #2' : template,
    caption: 'Три опытных комика\nс лучшим материалом',
    time: '20:00',
    photo: photos[variant] && '/event-cards/'+photos[variant],
    preview: true
  }));
}
