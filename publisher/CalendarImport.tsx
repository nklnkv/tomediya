import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Checkbox,Dialog,TextArea,TextInput} from '@gravity-ui/uikit';
import {api} from './api';
import {Choice} from './Choice';

const labels={
  name:'Название',description:'Описание',disclaimer:'Дисклеймер',participants:'Комики, по одному в строке',
  venue:'Площадка',address:'Адрес',notes:'Уточнения площадки',website:'Страница продаж',age:'Возраст',
  scheme:'Схема',general:'Место в зале, ₽',front:'Первый ряд, ₽',other:'Второй ряд, ₽',bar:'Бар, ₽',
  quantity:'Количество билетов',caption:'Короткий текст для афиши',template:'Шаблон афиши',eventType:'Тип мероприятия'
};
type Field=keyof typeof labels;
type Setup={connected:boolean;name:string};
type Review={reviewId:string;total:number;skipped:number;batchSize:number;targets:{key:string;name:string}[];templates:string[]};
type Source={id:string;title:string;date:string;time:string;location:string;text:string};
type Proposal={source:Source;time:string;past:boolean;target:string;selected:boolean;duplicate:boolean;changes:Record<Exclude<Field,'participants'>,string>&{participants:string[]}};
type Row=Omit<Proposal,'changes'>&{changes:Record<Field,string>;date:string;time:string};
const dateFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tomsk',year:'numeric',month:'2-digit',day:'2-digit'});

export function CalendarImport({close,saved}:{close:()=>void;saved:(message:string)=>void}){
  const [setup,setSetup]=useState<Setup>(),[feedUrl,setFeedUrl]=useState(''),[editingFeed,setEditingFeed]=useState(false);
  const [from,setFrom]=useState(()=>dateFormat.format(Date.now())),[to,setTo]=useState(()=>dateFormat.format(Date.now()+6*86400000));
  const [review,setReview]=useState<Review>(),[rows,setRows]=useState<Row[]>([]);
  const [busy,setBusy]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const mounted=useRef(true);
  const [expanded,setExpanded]=useState<Set<string>>(new Set());
  async function load(){
    const status:Setup=await api('calendar-status');
    if(!mounted.current)return;
    setSetup(status);
  }
  async function connect(){
    const next:Setup=await api('calendar-feed',{url:feedUrl.trim()});
    if(!mounted.current)return;
    setSetup(next);setFeedUrl('');setEditingFeed(false);
  }
  async function run(action:()=>Promise<void>){
    setBusy(true);setError('');
    try{await action();}catch(e){if(mounted.current)setError(e instanceof Error?e.message:'Ошибка запроса.');}
    finally{if(mounted.current)setBusy(false);}
  }
  useEffect(()=>{
    mounted.current=true;
    void run(load);
    return ()=>{mounted.current=false;};
  },[]);
  async function analyze(){
    const info:Review=review??await api('calendar-review',{from,to});
    if(!mounted.current)return;
    setReview(info);
    for(let offset=rows.length;offset<info.total&&mounted.current;offset+=info.batchSize){
      const part:Proposal[]=await api('calendar-analyze',{reviewId:info.reviewId,offset});
      if(!mounted.current)return;
      setRows(prev=>[...prev,...part.map(row=>({...row,date:row.source.date,
        changes:{...row.changes,eventType:row.changes.eventType||'Стендап',participants:row.changes.participants.join('\n')}}))]);
    }
  }
  function update(id:string,patch:Partial<Row>){
    setRows(prev=>prev.map(row=>row.source.id===id?{...row,...patch}:row));
  }
  const selected=rows.filter(row=>row.selected);
  async function save(){
    if(!review)return;
    setSaving(true);
    try{
      const result=await api('calendar-save',{reviewId:review.reviewId,rows:selected.map(row=>({
        sourceId:row.source.id,target:row.target,date:row.date,time:row.time,
        changes:{...row.changes,participants:row.changes.participants.split('\n').map(s=>s.trim()).filter(Boolean)}
      }))});
      saved('Сохранено в расписании: '+result.saved+'. Уже импортировано: '+result.skipped+'.');
    }finally{setSaving(false);}
  }
  function input(row:Row,key:Field){
    const value=row.changes[key];
    const change=(v:string)=>update(row.source.id,{changes:{...row.changes,[key]:v}});
    if(key==='template'||key==='scheme'||key==='eventType'){
      const options=key==='template'?['',...(review?.templates??[])]:key==='scheme'?['','Рассадка','Место в зале']:['Стендап','Юмор'];
      return <Choice key={key} label={labels[key]} value={value} onChange={change}
        options={options.map(item=>({value:item,content:item||'Не указано'}))}/>;
    }
    return <label key={key}>{labels[key]}{['description','disclaimer','participants','notes'].includes(key)
      ?<TextArea value={value} onUpdate={change} minRows={2}/>
      :<TextInput value={value} onUpdate={change}/>}</label>;
  }
  const complete=review&&review.total===rows.length;
  return <Dialog open hasCloseButton={!saving} onOpenChange={v=>{if(!v&&!saving)close();}} aria-labelledby="calendar-title">
    <Dialog.Header id="calendar-title" caption="Импорт из Google Календаря"/>
    <Dialog.Body><div className="calendar-import">
      {error&&<Alert theme="danger" message={error}/>}
      {setup&&!review&&<>
        {(!setup.connected||editingFeed)?<>
          <label>Ссылка iCal<TextInput type="password" autoComplete="off" disabled={busy} value={feedUrl} onUpdate={setFeedUrl}/></label>
          <p>В настройках нужного Google Календаря откройте «Интеграция календаря» и скопируйте «Секретный адрес в формате iCal».</p>
          <div className="tools"><Button view="action" disabled={busy||!feedUrl.trim()} onClick={()=>void run(connect)}>Подключить календарь</Button>
            {setup.connected&&<Button disabled={busy} onClick={()=>{setEditingFeed(false);setFeedUrl('');setError('');}}>Отмена</Button>}</div>
        </>:<>
          <div className="tools"><strong>{setup.name}</strong><Button disabled={busy} onClick={()=>setEditingFeed(true)}>Сменить ссылку iCal</Button></div>
          <div className="calendar-range"><label>С <input type="date" disabled={busy} value={from} onChange={e=>setFrom(e.target.value)}/></label>
            <label>По <input type="date" disabled={busy} min={from} value={to} onChange={e=>setTo(e.target.value)}/></label></div>
          <p>Даты указаны по Томску. Записи выбранного периода будут отправлены в provod.ai для разбора.</p>
          <Button view="action" disabled={busy||!from||!to||to<from} onClick={()=>void run(analyze)}>Разобрать события</Button>
        </>}
      </>}
      {busy&&!saving&&<p role="status">{review?'Разобрано '+rows.length+' из '+review.total+'…':'Загрузка…'}</p>}
      {review&&<>
        <div className="tools"><strong>{from} — {to}</strong><Button disabled={busy} onClick={()=>{setReview(undefined);setRows([]);setExpanded(new Set());setError('');}}>Изменить период</Button></div>
        {review.skipped>0&&<p>Уже импортировано: {review.skipped}.</p>}
        {review.total===0&&<p>За этот период новых записей нет.</p>}
        {!complete&&!busy&&<Button onClick={()=>void run(analyze)}>Продолжить разбор</Button>}
        {rows.map(row=><section className="calendar-row" key={row.source.id}>
          <Checkbox checked={row.selected} disabled={busy} onUpdate={selected=>update(row.source.id,{selected})}>{row.source.title||'Без названия'} · {row.source.date} {row.source.time}</Checkbox>
          <details onToggle={event=>{
            const open=event.currentTarget.open;
            setExpanded(prev=>{
              const next=new Set(prev);
              if(open)next.add(row.source.id);else next.delete(row.source.id);
              return next;
            });
          }}><summary>Проверить и исправить</summary>
            {expanded.has(row.source.id)&&<fieldset disabled={busy}>
              <details><summary>Запись календаря</summary><p>{row.source.date} · {row.source.time||'Весь день'} · {row.source.location}</p><p className="calendar-text">{row.source.text||row.source.title}</p></details>
              <Choice label="Сохранить как" value={row.target} options={[{value:'',content:'Черновик нового мероприятия'},...review.targets.map(t=>({value:t.key,content:'Сеанс · '+t.name}))]} onChange={target=>update(row.source.id,{target})}/>
              {row.past&&<p>Прошедший сеанс скрыт в актуальном расписании.</p>}
              {row.duplicate&&<p>При разборе найден сеанс на ту же дату и время.</p>}
              <label>Дата сеанса <input type="date" value={row.date} onChange={e=>update(row.source.id,{date:e.target.value})}/></label>
              <label>Начало по Томску <input type="time" value={row.time} onChange={e=>update(row.source.id,{time:e.target.value})}/></label>
              {row.target?input(row,'participants'):(Object.keys(labels) as Field[]).map(key=>input(row,key))}
            </fieldset>}
          </details>
          <small>{row.target?'Сеанс · '+review.targets.find(t=>t.key===row.target)?.name:'Черновик · '+row.changes.name}</small>
        </section>)}
      </>}
      {!setup&&!busy&&<Button onClick={()=>void run(load)}>Повторить</Button>}
    </div></Dialog.Body>
    <Dialog.Footer textButtonCancel="Закрыть" onClickButtonCancel={close} propsButtonCancel={{disabled:saving}}
      textButtonApply={complete&&rows.length?'Сохранить выбранные ('+selected.length+')':undefined}
      propsButtonApply={{disabled:busy||!selected.length}} loading={saving}
      onClickButtonApply={complete&&rows.length?()=>void run(save):undefined}/>
  </Dialog>;
}
