import {useEffect,useState} from 'react';
import {Alert,Dialog,TextArea,TextInput} from '@gravity-ui/uikit';
import {Choice} from './Choice';
import {api} from './api';

export type EditTarget={mode:'new'|'add'|'event'|'session';id?:number};
const common:Record<string,string>={name:'Название',template:'Шаблон афиши',venue:'Площадка',address:'Адрес',description:'Описание',disclaimer:'Дисклеймер',scheme:'Схема',front:'Первый ряд, ₽',other:'Второй ряд, ₽',bar:'Бар, ₽',general:'Место в зале, ₽',quantity:'Количество билетов',website:'Страница продаж',notes:'Уточнения',age:'Возраст',city:'Город',currency:'Валюта',payment:'Получатель платежей',gateway:'Передача по шлюзу',fee:'Сервисный сбор'};
const session:Record<string,string>={date:'Дата',time:'Начало по Томску',participants:'Участники по порядку'};
const initial:Record<string,string>={city:'Томск',currency:'RUB',age:'18+',payment:'ИП Николаенков А.В.',gateway:'Все билеты',fee:'10%',scheme:'Место в зале',quantity:'50'};
export function ScheduleEditor({target,templates,close,saved}:{target:EditTarget;templates:string[];close:()=>void;saved:(key:string)=>void}){
  const [names,setNames]=useState<string[]>([]);
  useEffect(()=>{void api('comedians').then(setNames).catch(()=>{});},[]);
  const [values,setValues]=useState(initial),[original,setOriginal]=useState(initial);
  const [revision,setRevision]=useState(''),[loading,setLoading]=useState(Boolean(target.id)),[saving,setSaving]=useState(false),[error,setError]=useState('');
  useEffect(()=>{
    if(!target.id)return;
    let active=true;
    api('schedule-record?id='+target.id).then(({record,revision})=>{
      if(!active)return;
      const v={...record,date:record.date.split('.').reverse().join('-'),participants:record.participants.join('\n')};
      if(target.mode==='add')Object.assign(v,{date:'',time:'',participants:''});
      setValues(v);setOriginal(v);setRevision(revision);
    }).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[target]);
  const fields={...(target.mode==='new'||target.mode==='event'?common:{}),...(target.mode==='event'?{}:session)};
  const title={new:'Новое мероприятие и первый сеанс',add:'Добавить сеанс',session:'Редактировать сеанс',event:'Редактировать мероприятие'}[target.mode];
  async function save(){
    setSaving(true);setError('');
    try{
      const changes:Record<string,string|string[]>={};
      for(const field of Object.keys(fields)){
        const v=values[field]||'';
        if(target.mode!=='new'&&v===(original[field]||''))continue;
        changes[field]=field==='participants'?v.split('\n').map(n=>n.trim()).filter(Boolean):field==='date'?v.split('-').reverse().join('.'):v;
      }
      const result=await api('schedule-save',{...target,revision,changes});
      saved(result.key);
    }catch(e){setError(e instanceof Error?e.message:'Ошибка сохранения');setSaving(false);}
  }
  return <Dialog open onOpenChange={v=>{if(!v&&!saving)close();}} aria-labelledby="schedule-editor-title">
    <Dialog.Header id="schedule-editor-title" caption={title}/>
    <Dialog.Body><div className="confirm schedule-editor">
      {error&&<Alert theme="danger" message={error}/>}
      {Object.entries(fields).map(([field,label])=>{
        const value=values[field]||'',onUpdate=(v:string)=>setValues(prev=>({...prev,[field]:v}));
        if(field==='participants'){
          const lineup=value.split('\n');
          return <div key={field}><span>{label}</span>
            <datalist id="schedule-comedians">{names.map(n=><option key={n} value={n}/>)}</datalist>
            {lineup.map((n,i)=><input key={i} list="schedule-comedians" aria-label={'Участник '+(i+1)} value={n} disabled={loading||saving}
              onChange={e=>onUpdate(lineup.map((name,j)=>j===i?e.target.value:name).join('\n'))}/>)}
            {lineup.length<8&&lineup.at(-1)?.trim()&&<button type="button" disabled={saving} onClick={()=>onUpdate(value+'\n')}>Добавить участника</button>}
          </div>;
        }
        if(field==='template'||field==='scheme'){
          const options=field==='scheme'?['Рассадка','Место в зале']:['',...templates];
          return <Choice key={field} label={label} disabled={loading||saving} value={value}
            options={[...new Set([...options,value])].map(v=>({value:v,content:v||'Не выбран'}))} onChange={onUpdate}/>;
        }
        return <label key={field}>{label}
          {['description','disclaimer','notes'].includes(field)?<TextArea value={value} onUpdate={onUpdate} disabled={loading||saving} minRows={2}/>:
          (field==='date'||field==='time')?<input type={field} value={value} disabled={loading||saving} onChange={e=>onUpdate(e.target.value)}/>:<TextInput value={value} onUpdate={onUpdate} disabled={loading||saving}/>}
        </label>;
      })}
    </div></Dialog.Body>
    <Dialog.Footer textButtonApply="Сохранить" textButtonCancel="Отмена" loading={saving}
      propsButtonApply={{disabled:loading||saving||Boolean(target.id&&!revision)}} propsButtonCancel={{disabled:saving}}
      onClickButtonCancel={close} onClickButtonApply={()=>void save()}/>
  </Dialog>;
}
