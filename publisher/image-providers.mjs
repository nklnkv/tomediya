export const portraitModel = 'gpt-image-2.5-sunburst';

// Only a provider ID crosses the API and queue boundaries. Credentials stay on the server.
const providers = new Map([
  ['provod', {name:'provod.ai', host:'api.provod.ai', key:'PROVOD_API_KEY', fileField:'image[]', timeout:420000}],
  ['aitunnel', {name:'AITUNNEL', host:'api.aitunnel.ru', key:'AITUNNEL_API_KEY', fileField:'image', timeout:570000}]
]);

export class ProviderError extends Error {}

export function imageProvider(id = 'provod') {
  const provider = providers.get(id);
  if (!provider) throw new ProviderError('Неизвестный сервис обработки фото.');
  return provider;
}

export function authorization(id) {
  const {key} = imageProvider(id);
  const secret = process.env[key]?.trim();
  if (!secret) throw new ProviderError('На сервере панели не задан ' + key + '.');
  return 'Bearer ' + secret;
}

function connectionError(error, {name,host}) {
  const code = error.cause?.code;
  if (['ENOTFOUND','EAI_AGAIN'].includes(code))
    return new ProviderError('Сервер панели не смог определить адрес ' + host + ' через DNS.');
  if (error.name === 'TimeoutError' || ['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))
    return new ProviderError('Истекло время ожидания ответа ' + name + '.');
  if (['ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','ECONNRESET','UND_ERR_SOCKET'].includes(code))
    return new ProviderError('Ошибка соединения с ' + name + ' (' + code + ').');
  if (/^(CERT_|ERR_TLS_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_)/.test(code))
    return new ProviderError('Не удалось проверить TLS-сертификат ' + name + '.');
  return new ProviderError('Не удалось установить соединение с ' + name + '.');
}

export async function providerFetch(id, path, options) {
  const provider = imageProvider(id);
  const origin = 'https://' + provider.host;
  const url = new URL(path, origin);
  if (url.origin !== origin) throw new ProviderError('Недопустимый адрес ' + provider.name + '.');
  try {
    return await fetch(url, {...options, redirect:'error'});
  } catch (error) {
    throw connectionError(error, provider);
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
  ['IMAGE_REQUEST_ABORTED','Запрос обработки фото прерван.'],
  ['permission_denied','Проверьте ограничения ключа по IP и модели, а также не приостановлен ли ключ.'],
  ['model_not_found','Модель недоступна с этим ключом.'],
  ['insufficient_balance','Недостаточно средств на балансе.'],
  ['budget_exceeded','Исчерпан бюджет ключа.'],
  ['sensitive_data_blocked','Запрос заблокирован настройками защиты данных ключа.'],
  ['provider_error','Поставщик модели вернул ошибку.'],
  ['provider_unavailable','Поставщик модели временно недоступен.'],
  ['upstream_invalid_response','Поставщик модели вернул некорректный ответ.'],
  ['service_unavailable','Сервис временно недоступен.']
]);

// Only locally composed messages may be saved in the poster queue or sent to the browser.
export async function providerJson(id, path, {onStart,...options}, parse = value=>value) {
  const provider = imageProvider(id);
  const headers = {Authorization:authorization(id)};
  if(onStart)await onStart();
  const response = await providerFetch(id, path, {...options,headers});
  let requestId = response.headers.get('x-request-id');
  try {
    if (!response.ok) {
      const body = await response.json().catch(()=>null);
      const code = id==='aitunnel' ? body?.error?.type : body?.error?.code ?? body?.code;
      requestId ??= body?.error?.request_id;
      const reason = publicErrors.has(code) ? publicErrors.get(code)+' ('+code+')' :
        reasons[response.status] || (response.status >= 500 ? 'Ошибка на стороне сервиса или шлюза.' : 'Запрос отклонён.');
      throw new ProviderError(provider.name + ' · HTTP ' + response.status + '. ' + reason);
    }
    return parse(await response.json());
  } catch (error) {
    const failure = error instanceof ProviderError ? error : error instanceof SyntaxError
      ? new ProviderError('От ' + provider.name + ' получен некорректный ответ вместо JSON.') : connectionError(error, provider);
    if (typeof requestId==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(requestId) && !/^sk[-_]/i.test(requestId) &&
        ![...providers.values()].some(p=>process.env[p.key]?.trim() && requestId.includes(process.env[p.key].trim())))
      failure.message += ' ID запроса — ' + requestId + '.';
    throw failure;
  }
}

export async function checkAitunnelKey() {
  const key = await providerJson('aitunnel','/v1/aitunnel/key',{signal:AbortSignal.timeout(15000)});
  if (!key || (key.allowed_models !== null && !Array.isArray(key.allowed_models)))
    throw new ProviderError('Не удалось подтвердить ключ по ответу AITUNNEL.');
  if (key.allowed_models && !key.allowed_models.includes(portraitModel))
    throw new ProviderError('Разрешите модель ' + portraitModel + ' в настройках ключа AITUNNEL.');
  if (key.budget?.remaining != null && Number(key.budget.remaining) <= 0)
    throw new ProviderError('Исчерпан бюджет ключа AITUNNEL.');
  return {ok:true};
}
