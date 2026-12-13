const origin = 'https://api.provod.ai';

export function provodAuthorization() {
  const key = process.env.PROVOD_API_KEY?.trim();
  if (!key) throw Error('Для работы с provod.ai задайте PROVOD_API_KEY в панели.');
  return 'Bearer ' + key;
}

export function provodFetch(path, options) {
  const url = new URL(path, origin);
  if (url.origin !== origin) throw Error('Недопустимый адрес provod.ai.');
  return fetch(url, {...options, redirect: 'error'});
}
