const origin = 'https://api.provod.ai';

// Only locally composed messages may be saved in the poster queue or sent to the browser.
export class ProvodError extends Error {}

export function provodAuthorization() {
  const key = process.env.PROVOD_API_KEY?.trim();
  if (!key) throw new ProvodError('На сервере панели не задан PROVOD_API_KEY.');
  return 'Bearer ' + key;
}

function connectionError(error) {
  const code = error.cause?.code;
  if (['ENOTFOUND','EAI_AGAIN'].includes(code))
    return new ProvodError('Сервер панели не смог определить адрес api.provod.ai через DNS.');
  if (error.name === 'TimeoutError' || ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))
    return new ProvodError('Истекло время ожидания ответа provod.ai.');
  if (['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ECONNRESET','UND_ERR_SOCKET'].includes(code))
    return new ProvodError('Ошибка соединения с provod.ai (' + code + ').');
  if (/^(CERT_|ERR_TLS_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_)/.test(code))
    return new ProvodError('Не удалось проверить TLS-сертификат provod.ai.');
  return new ProvodError('Не удалось установить соединение с provod.ai.');
}

export async function provodFetch(path, options) {
  const url = new URL(path, origin);
  if (url.origin !== origin) throw Error('Недопустимый адрес provod.ai.');
  try {
    return await fetch(url, {...options, redirect: 'error'});
  } catch (error) {
    throw connectionError(error);
  }
}

const reasons = {
  400: 'Проверьте параметры запроса.',
  401: 'Ключ API не принят. Проверьте его срок действия.',
  402: 'Проверьте баланс и лимит расходов.',
  403: 'Проверьте права ключа и доступ к модели.',
  413: 'Исходное изображение слишком большое.',
  422: 'Проверьте формат изображения и параметры модели.',
  429: 'Достигнут лимит запросов.',
  504: 'Шлюз не дождался ответа модели.',
};

const publicErrors = new Map([
  ['API_KEY_SPEND_LIMIT_EXCEEDED','Исчерпан лимит расходов ключа.'],
  ['FIRST_TOP_UP_REQUIRED','Сервис требует первое пополнение баланса.'],
  ['MODEL_PARAMETER_COMBINATION_INVALID','Модель не принимает сочетание параметров.'],
  ['MODEL_CAPABILITY_METADATA_UNAVAILABLE','Не удалось проверить возможности модели.'],
  ['MODEL_NOT_AVAILABLE','Модель временно недоступна.'],
  ['IMAGE_UPSTREAM_INVALID_REQUEST','Поставщик модели отклонил запрос.'],
  ['IMAGE_UPSTREAM_INVALID_RESPONSE','Поставщик модели вернул некорректный ответ.'],
  ['IMAGE_UPSTREAM_RATE_LIMITED','Достигнут лимит запросов поставщика модели.'],
  ['IMAGE_UPSTREAM_UNAVAILABLE','Поставщик модели недоступен.'],
  ['IMAGE_UPSTREAM_FAILED','Поставщик модели не выполнил запрос.'],
  ['IMAGE_ARTIFACT_STORAGE_FAILED','Сервис не смог сохранить изображение.'],
  ['IMAGE_REQUEST_ABORTED','Запрос обработки фото прерван.']
]);

export async function provodJson(path, options, parse = value=>value) {
  const response = await provodFetch(path, options);
  const id = response.headers.get('x-request-id');
  try {
    if (!response.ok) {
      // A proxy can also return plain text or HTML. Keep the status in that case.
      const body = await response.json().catch(()=>null);
      const code = body?.error?.code ?? body?.code;
      const reason = publicErrors.has(code) ? publicErrors.get(code)+' ('+code+')' :
        reasons[response.status] || (response.status >= 500 ? 'Ошибка на стороне сервиса или шлюза.' : 'Запрос отклонён.');
      throw new ProvodError('provod.ai · HTTP ' + response.status + '. ' + reason);
    }
    return parse(await response.json());
  } catch (error) {
    const failure = error instanceof ProvodError ? error : error instanceof SyntaxError
      ? new ProvodError('От provod.ai получен некорректный ответ вместо JSON.') : connectionError(error);
    if (id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && !id.includes(process.env.PROVOD_API_KEY?.trim()) && !/^sk[-_]/i.test(id))
      failure.message += ' ID запроса — ' + id + '.';
    throw failure;
  }
}

export async function checkProvodKey() {
  const {data} = await provodJson('/v1/key', {
    headers: {Authorization: provodAuthorization()}, signal: AbortSignal.timeout(15000)
  }) ?? {};
  if (!data || typeof data.is_management_key !== 'boolean')
    throw new ProvodError('Не удалось подтвердить ключ по ответу provod.ai.');
  if (data.is_management_key)
    throw new ProvodError('Для обработки изображений нужен обычный ключ provod.ai.');
  if (data.limit_remaining === 0 || (Array.isArray(data.spend_limits) && data.spend_limits.some(limit=>limit?.remaining_amount != null && Number(limit.remaining_amount) <= 0)))
    throw new ProvodError('Ключ принят, но лимит расходов provod.ai исчерпан.');
  return {ok:true};
}
