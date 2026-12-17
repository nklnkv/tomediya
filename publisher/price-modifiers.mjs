import {digest} from './model.mjs';

const hour=3600000;
const tomsk=timestamp=>new Date(timestamp+7*hour).toISOString().slice(0,19);
const moscow=timestamp=>new Date(timestamp+3*hour).toISOString().slice(0,19)+'+03:00';
const dateTime=/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?$/;
function localTime(value){
  if(typeof value!=='string'||!dateTime.test(value))return NaN;
  const seconds=value.length===16?value+':00':value;
  const time=Date.parse(seconds+'+07:00');
  return Number.isFinite(time)&&tomsk(time)===seconds?time:NaN;
}
function sourceTime(value){
  if(typeof value!=='string')return NaN;
  const match=/^(.+?)(?:\.0+)?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if(!match||!Number.isFinite(localTime(match[1])))return NaN;
  return Date.parse(value);
}
function amount(value){
  if(typeof value!=='string'||!/^\d+(?:[.,]\d{1,2})?$/.test(value))return;
  const price=value.replace(',','.');
  if(Number(price)>0&&Number.isSafeInteger(Math.round(Number(price)*100)))return price;
}
const threshold=value=>typeof value==='string'&&/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)>0;

function readRule(rule){
  const type=rule?.type;
  const unsupported={type:'unsupported',kind:typeof type==='string'&&type?type:'unknown'};
  const empty=value=>value==null||value==='';
  // Don't silently discard an additional condition when copying a rule.
  const known=['type','value','active_from','active_to','sales_count_value'];
  if(!['number','string'].includes(typeof rule?.value)||Object.keys(rule).some(key=>!known.includes(key)&&!empty(rule[key])))return unsupported;
  const value=amount(String(rule.value));
  if(value&&type==='date'&&empty(rule.sales_count_value)){
    const from=sourceTime(rule.active_from),to=sourceTime(rule.active_to);
    if(from<to)return {type,value,from:tomsk(from),to:tomsk(to)};
  }
  if(value&&type==='sales_count'&&empty(rule.active_from)&&empty(rule.active_to)&&['number','string'].includes(typeof rule.sales_count_value)){
    const count=String(rule.sales_count_value);
    if(threshold(count))return {type,value,count};
  }
  return unsupported;
}

function rulesOf(modifiers){
  if(modifiers==null)return [];
  if(Array.isArray(modifiers))return modifiers.map(readRule);
  // Qtickets also declares modifiers as an object. Preserve numeric slot order.
  if(typeof modifiers==='object'&&Object.keys(modifiers).every(key=>/^\d+$/.test(key)))
    return Object.values(modifiers).map(readRule);
  return [readRule(modifiers)];
}

function tariffName(zones,price,index){
  const id=String(price.id??'#'+index);
  const tables=zones.TABLES;
  if(id===String(zones['mesto-v-zale']?.price_id))return 'Место в зале';
  if(id===String(tables?.rows?.[1]?.price_id))return 'Первый ряд';
  if(id===String(tables?.price_id))return tables.rows?.[1]?.price_id?'Второй ряд':'Столики';
  if(id===String(zones.BAR?.price_id))return 'Бар';
  return 'Тариф '+(index+1);
}

// Object property order can differ between the Qtickets listing and the show
// endpoint. Array order, including modifier priority, is significant.
function canonical(value){
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));
  return value;
}
function snapshot(group,source){
  const zones=source?.scheme_properties?.zones;
  if(!zones||!Array.isArray(source.prices)||!source.prices.length)return;
  const existing=group.kind==='existing';
  const donorStart=existing?Date.parse(source.start_date):undefined;
  if(existing&&(!Number.isFinite(donorStart)||source.id!==group.donorId))return;
  const prices=[];
  for(const [index,price] of source.prices.entries()){
    if(!['number','string'].includes(typeof price?.default_price)||!amount(String(price.default_price)))return;
    prices.push({name:tariffName(zones,price,index),base:Number(price.default_price),rules:rulesOf(price.modifiers)});
  }
  const token=digest(canonical([group.key,group.eventId,group.donorId,donorStart,source.scheme_properties,
    source.prices.map(({id,default_price,color_theme,modifiers})=>[id,default_price,color_theme,modifiers])]));
  return {token,donorStart,prices};
}

export function pricePreview(group,event){
  if(!group?.shows?.length||group.issues?.length)return;
  if(group.kind==='new')return snapshot(group,group.shows[0].payload);
  if(group.kind==='existing'&&event?.id===group.eventId&&Array.isArray(event?.shows))
    return snapshot(group,event.shows.find(s=>s.id===group.donorId));
}

function fields(value,...keys){
  return value!==null&&typeof value==='object'&&!Array.isArray(value)&&
    Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
}
function writeRule(rule){
  const dated=rule?.type==='date'&&fields(rule,'type','value','from','to');
  const counted=rule?.type==='sales_count'&&fields(rule,'type','value','count');
  if(!dated&&!counted)throw Error('Неподдерживаемый модификатор. Удалите его для новой даты или настройте сеанс в Qtickets.');
  const value=amount(rule.value);
  if(!value)throw Error('Укажите положительную цену модификатора с точностью до копейки.');
  if(dated){
    const from=localTime(rule.from),to=localTime(rule.to);
    if(!(from<to))throw Error('Укажите корректные даты модификатора. Начало должно быть раньше окончания.');
    return {type:'date',value,active_from:moscow(from),active_to:moscow(to),sales_count_value:''};
  }
  if(!threshold(rule.count))throw Error('Укажите положительное целое количество проданных билетов.');
  return {type:'sales_count',value,active_from:'',active_to:'',sales_count_value:rule.count};
}

// Only the rules are editable. Never take tariff IDs, amounts, colours or
// seating assignments from the browser, even when the preview token matches.
export function pricesByStart(group,pricing,source=group.shows[0]?.payload){
  const current=snapshot(group,source);
  if(!current)throw Error('Не удалось проверить тарифы. Обновите предпросмотр.');
  if(pricing===undefined){
    if(current.prices.some(p=>p.rules.length))
      throw Error('У ближайшего сеанса есть ценовые модификаторы. Проверьте их для новых дат перед публикацией.');
  }else if(!fields(pricing,'token','shows')||pricing.token!==current.token){
    throw Error('Тарифы, модификаторы или схема изменились. Обновите предпросмотр.');
  }
  const drafts=pricing===undefined?group.shows.map(({start})=>({start,rules:current.prices.map(()=>[])})):pricing.shows;
  const starts=new Set(group.shows.map(s=>s.start));
  if(!Array.isArray(drafts)||drafts.length!==starts.size)throw Error('Проверьте цены для всех публикуемых сеансов.');
  const result=new Map();
  for(const draft of drafts){
    if(!fields(draft,'start','rules')||!starts.delete(draft.start))
      throw Error('Список сеансов изменился. Обновите предпросмотр.');
    if(!Array.isArray(draft.rules)||draft.rules.length!==current.prices.length)
      throw Error('Проверьте модификаторы для каждого тарифа.');
    const prices=source.prices.map(({default_price,color_theme},index)=>{
      const rules=draft.rules[index];
      if(!Array.isArray(rules))throw Error('Проверьте список модификаторов тарифа.');
      const price={default_price,color_theme};
      if(rules.length)price.modifiers=rules.map(writeRule);
      return price;
    });
    result.set(draft.start,prices);
  }
  return result;
}
