import {authorization,providerFetch,providerJson,ProviderError} from './image-providers.mjs';

// The calendar importer and VPS checks always use Provod, independent of the photo selection.
export const provodAuthorization = () => authorization('provod');
export const provodFetch = (path,options) => providerFetch('provod',path,options);

export async function checkProvodKey() {
  const {data} = await providerJson('provod','/v1/key',{signal:AbortSignal.timeout(15000)}) ?? {};
  if (!data || typeof data.is_management_key !== 'boolean')
    throw new ProviderError('Не удалось подтвердить ключ по ответу provod.ai.');
  if (data.is_management_key)
    throw new ProviderError('Для обработки изображений нужен обычный ключ provod.ai.');
  if (data.limit_remaining === 0 || (Array.isArray(data.spend_limits) && data.spend_limits.some(limit=>limit?.remaining_amount != null && Number(limit.remaining_amount) <= 0)))
    throw new ProviderError('Ключ принят, но лимит расходов provod.ai исчерпан.');
  return {ok:true};
}
