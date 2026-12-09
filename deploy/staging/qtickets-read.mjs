// Only the internal staging network can reach this reader. Credentials never
// enter either application. The client cannot choose an upstream URL or method.
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function createReader(keys, request = fetch) {
  return http.createServer(async (req, res) => {
    function fail(status, message) {
      res.writeHead(status, {'Content-Type':'application/json'});
      res.end(JSON.stringify({error:message}));
    }
    if (req.method !== 'GET') return fail(405, 'Только чтение');
    const [path] = req.url.split('?');
    const rest = /^\/api\/rest\/v1\/(events|shows)(\/\d+)?$/.test(path);
    const partner = /^\/api\/partners\/v1\/events\/(seatmap|offers)\/\d+\/\d+$/.test(path);
    if (!rest && !partner) return fail(404, 'Неизвестный ресурс');
    const query = new URLSearchParams(req.url.split('?').slice(1).join('?'));
    if ([...query.keys()].some(key => !rest || key !== 'payload')) return fail(400, 'Неизвестный параметр');
    const token = rest ? keys.rest : keys.partners;
    if (!token) return fail(503, 'Ключ Qtickets не настроен');
    try {
      const upstream = await request('https://qtickets.ru' + req.url, {
        method:'GET', redirect:'error', signal:AbortSignal.timeout(20000),
        headers:{Accept:'application/json', Authorization:'Bearer ' + token}
      });
      if (!upstream.ok) return fail(upstream.status, 'Ошибка чтения Qtickets');
      const data = await upstream.json();
      if (data.error || data.status === 'error') return fail(502, 'Qtickets вернул ошибку');
      res.writeHead(200, {'Content-Type':'application/json'});
      res.end(JSON.stringify(data));
    } catch {
      fail(502, 'Qtickets недоступен');
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const keys = JSON.parse(readFileSync('/run/secrets/qtickets.json', 'utf8'));
  createReader(keys).listen(8080, '0.0.0.0');
}
