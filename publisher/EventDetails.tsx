import {CountBadge} from './CountBadge';
import {useState} from 'react';
import {Button,Label,Select,Switch,TextInput,TextArea} from '@gravity-ui/uikit';

import cities from './qtickets-cities.json';
import form from './qtickets-form.json';
import {textDifference} from './text-difference';

const cityNames=Object.keys(cities).sort((a,b)=>a.localeCompare(b,'ru'));
type Change={field:string;label:string;oldValue:string;newValue:string;token:string};
export type LocalEvent=Record<string,string>;
type Props={status:string;statusTheme:'normal'|'success';local:LocalEvent;differences:Change[];disabled:boolean;save:(key:string,value:string)=>Promise<void>;sync:(token:string)=>void;importDescription:(token:string)=>void};
export function PosterCaption({value,save,disabled}:{value:string;save:(value:string)=>Promise<void>;disabled:boolean}){
  const [draft,setDraft]=useState<string|null>(null);
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  async function commit(){
    if(draft===null||saving)return;
    const text=draft.trim();
    if(text===value){setDraft(null);setError('');return;}
    setSaving(true);
    try{await save(text);setDraft(null);setError('');}
    catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить описание.');}
    finally{setSaving(false);}
  }
  return <TextArea minRows={1} placeholder="Добавить короткое описание" controlProps={{'aria-label':'Короткое описание для афиш'}}
    value={draft??value} disabled={disabled} readOnly={saving} onUpdate={text=>{setDraft(text);setError('');}}
    validationState={error?'invalid':undefined} errorMessage={error} onBlur={()=>void commit()}
    onKeyDown={e=>{if(e.key==='Escape'&&!saving){setDraft(null);setError('');}}}/>;
}
type FieldOptions={choices?:string[];multiple?:boolean;heading?:boolean;multiline?:boolean;numeric?:'decimal'|'numeric';url?:boolean;placeholder?:string};
function Field({label,value,save,disabled,choices,multiple,heading,multiline,numeric,url,placeholder}:FieldOptions&{
  label:string;value:string;save:(value:string)=>Promise<void>;disabled:boolean;
}){
  const [draft,setDraft]=useState<string|null>(null),[error,setError]=useState(''),[pending,setPending]=useState(false);
  const emptyTitle=heading&&/^Новое мероприятие(?: \d+)?$/.test(value);
  const display=draft??(emptyTitle?'':value);
  async function commit(raw:string){
    const next=raw.trim();
    if(pending||disabled)return;
    if(next===value.trim()){setDraft(null);setError('');return;}
    setDraft(raw);setPending(true);
    try{await save(next);setDraft(null);setError('');}
    catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить поле.');}
    finally{setPending(false);}
  }
  const validation={validationState:error?'invalid' as const:undefined,errorMessage:error};
  const common={value:display,disabled,readOnly:pending,placeholder:placeholder??label,...validation,
    onUpdate:(text:string)=>{setDraft(text);setError('');},
    onBlur:()=>{if(draft!==null)void commit(draft);},
    onKeyDown:(e:React.KeyboardEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
      if(e.nativeEvent.isComposing)return;
      if(e.key==='Escape'){setDraft(null);setError('');}
      if(e.key==='Enter'&&!multiline){e.preventDefault();e.currentTarget.blur();}
    }};
  const selected=display?display.split('\n'):[];
  return <div className={heading?'inline-field inline-title':'inline-field'}>
    {choices?<Select aria-label={label} width="max" filterable={choices.length>10} multiple={multiple} placeholder={label}
      value={selected} disabled={disabled||pending} {...validation}
      options={Array.from(new Set([...choices,...selected])).map(v=>({value:v,content:v==='RUB'?'Рубль':v}))}
      onUpdate={values=>void commit(values.join('\n'))}/>:
    multiline?<TextArea {...common} controlProps={{'aria-label':label,maxLength:1000}} minRows={4} maxRows={12} note={display.length+' / 1000'}/>:
    <TextInput {...common} size={heading?'xl':'m'} type={url?'url':'text'} controlProps={{'aria-label':label,inputMode:numeric}}/>}
  </div>;
}
function Difference({change}:{change:Change}){
  const {oldRuns,newRuns}=textDifference(change.oldValue,change.newValue);
  function render(runs:typeof oldRuns,side:'old'|'new'){
    const Mark=side==='old'?'del':'ins';
    return runs.length?runs.map((part,i)=>part.changed?<Mark key={i}>{part.text.replace(/\s/gu,char=>({' ':'·','\u00a0':'⍽','\t':'⇥','\r':'␍','\n':'↵\n'})[char]??char)}</Mark>:part.text):<em>пусто</em>;
  }
  return <><strong>{change.label}</strong><p>В Qtickets: {render(oldRuns,'old')}</p><p>В панели: {render(newRuns,'new')}</p></>;
}
export function EventDetails({status,statusTheme,local,differences,disabled,save,sync,importDescription}:Props){
  const [savingImportant,setSavingImportant]=useState(false),[importantError,setImportantError]=useState('');
  async function changeImportant(checked:boolean){
    setSavingImportant(true);setImportantError('');
    try{await save('important',checked?'1':'0');}
    catch(e){setImportantError(e instanceof Error?e.message:'Не удалось сохранить отметку.');}
    finally{setSavingImportant(false);}
  }
  function field(key:string,label:string,opts:FieldOptions={}){
    let value=local[key]||'';
    if(['general','front','other','bar'].includes(key))value=value.replace(/[\s₽]/g,'');
    if(key==='fee')value=value.replace(/\s*%$/,'');
    return <Field key={key} label={label} value={value} save={v=>save(key,v)} disabled={disabled} {...opts}/>;
  }
  const prices=local.scheme==='Рассадка'?[['front','Первый ряд'],['other','Второй ряд'],['bar','Бар']]:[['general','Место в зале']];
  return <>
    <div className="event-identity">
      {field('name','Название',{heading:true,placeholder:'Введите название мероприятия'})}
      <div className="tags">{field('eventType','Тип мероприятия',{choices:['Стендап','Юмор']})}<Label theme={statusTheme}>{status}</Label></div>
      <Switch checked={local.important==='1'} disabled={disabled||savingImportant} onUpdate={changeImportant}>Важное мероприятие</Switch>
      {importantError&&<span role="alert">{importantError}</span>}
    </div>
    <div className="event-facts">
      <div className="venue-fact"><small>Площадка</small>{field('venue','Площадка')}</div>
      <div><small>Схема</small>{field('scheme','Схема',{choices:['Место в зале','Рассадка']})}</div>
      {prices.map(([k,label])=><div key={k}><small>{label}</small>{field(k,'Цена · '+label,{numeric:'decimal'})}</div>)}
    </div>
    <details className="event-properties"><summary>Описание и реквизиты</summary><div className="extra-fields">
      <div className="description-fact"><small>Описание</small>{field('description','Описание',{multiline:true,placeholder:'Добавить описание'})}</div>
      <div className="description-fact"><small>Дисклеймер</small>{field('disclaimer','Дисклеймер',{multiline:true,placeholder:'Важно!'})}</div>
      <div><small>Адрес</small>{field('address','Адрес')}</div>
      <div><small>Возраст</small>{field('age','Возраст',{choices:form.ages})}</div>
      <div><small>Страница продаж</small>{field('website','Страница продаж',{url:true,placeholder:'https://…'})}</div>
      <div><small>Уточнения</small>{field('notes','Уточнения',{placeholder:'Вход, метро, зал, этаж и т. п.'})}</div>
      {local.scheme==='Место в зале'&&<div><small>Количество билетов</small>{field('quantity','Количество билетов',{numeric:'numeric'})}</div>}
      <div><small>Город</small>{field('city','Город',{choices:cityNames})}</div>
      <div><small>Валюта</small>{field('currency','Валюта',{choices:['RUB']})}</div>
      <div><small>Получатели платежей</small>{field('payment','Получатели платежей',{choices:Object.keys(form.payments),multiple:true})}</div>
      <div><small>Передача по шлюзу</small>{field('gateway','Передача по шлюзу',{choices:['Все билеты']})}</div>
      <div><small>Сервисный сбор, %</small>{field('fee','Сервисный сбор',{numeric:'decimal'})}<small>Сбор для продажи задаётся в кабинете Qtickets.</small></div>
    </div></details>
    {differences.length>0&&<details className="qt-differences"><summary>Расхождения с Qtickets <CountBadge count={differences.length} attention/></summary>
      {differences.map(d=><div key={d.token}><Difference change={d}/>
        <div className="tools">
          <Button disabled={disabled} onClick={()=>sync(d.token)}>Обновить в Qtickets</Button>
          {d.field==='description'&&<Button disabled={disabled} onClick={()=>importDescription(d.token)}>Загрузить из Qtickets</Button>}
        </div></div>)}
    </details>}
  </>;
}
