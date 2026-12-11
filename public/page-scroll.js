// Safari draws its translucent bars over the scrolling document. Embedded webviews
// keep the independent scroller so posters stay inside their browser controls.
const mobileSafari = /iPhone|iPod/.test(navigator.userAgent) &&
  /Version\/[\d.]+.*Mobile\/\S+ Safari\//.test(navigator.userAgent);
const touch = matchMedia('(pointer:coarse)');
function syncScrollLayout() {
  document.documentElement.classList.toggle('contained-scroll', touch.matches && !mobileSafari);
}
syncScrollLayout();
touch.addEventListener('change', syncScrollLayout);

export function pageScroller() {
  return document.documentElement.classList.contains('contained-scroll')
    ? document.querySelector('.page-content')
    : document.scrollingElement;
}
