import {useRef,useState,type ReactNode} from 'react';
import {Button,Icon,List,Popup,Text,TextInput} from '@gravity-ui/uikit';
import {Clock} from '@gravity-ui/icons';
import {DatePicker} from '@gravity-ui/date-components';
import {dateTime} from '@gravity-ui/date-utils';

type Start={date:string;time:string};
const hours=Array.from({length:24},(_,i)=>String(i).padStart(2,'0'));
const minutes=Array.from({length:60},(_,i)=>String(i).padStart(2,'0'));

function SessionTimePicker({value,disabled,onChange}:{value:string;disabled:boolean;onChange:(value:string)=>void}){
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const [hour,minute]=value.split(':');
  return <>
    <TextInput className="session-time" placeholder="ЧЧ:ММ" controlProps={{'aria-label':'Время начала по Томску',maxLength:5}}
      value={value} disabled={disabled} onUpdate={onChange}
      onBlur={()=>{if(/^\d:\d{2}$/.test(value))onChange('0'+value);}}
      endContent={<Button ref={trigger} view="flat-secondary" size="s" disabled={disabled}
        aria-label="Выбрать время" aria-haspopup="dialog" aria-expanded={open} onClick={()=>setOpen(!open)}><Icon data={Clock}/></Button>}/>
    <Popup open={open&&!disabled} anchorElement={trigger.current} onOpenChange={setOpen} returnFocus={trigger}
      placement="bottom-end">
      <div className="session-time-options" role="dialog" aria-label="Выбор времени по Томску">
        <List items={hours} aria-label="Часы" defaultActiveItemId={hour} selectionMode="single" selectedIds={hour?[hour]:[]}
          onItemAction={id=>onChange(id+':'+(minute||'00'))}/>
        <List items={minutes} aria-label="Минуты" defaultActiveItemId={minute} selectionMode="single" selectedIds={minute?[minute]:[]}
          onItemAction={id=>{onChange((hour||'00')+':'+id);setOpen(false);}}/>
      </div>
    </Popup>
  </>;
}
export function SessionStartEditor({date,time,revision,disabled,save,onCancel,status,children}:Start&{
  status:ReactNode;children:ReactNode;
  revision:string;disabled:boolean;save:(start:Start,revision:string)=>Promise<void>;onCancel?:()=>void;
}){
  const [draft,setDraft]=useState<(Start&{revision:string})|null>(null);
  const [pending,setPending]=useState(false),[error,setError]=useState('');
  const start=draft??{date,time:time.replace(/^(\d):/,'0$1:').slice(0,5)};
  const parsed=start.date?dateTime({input:start.date,format:'DD.MM.YYYY',timeZone:'Asia/Tomsk'}):null;
  const validDate=parsed?.isValid()&&parsed.year()>=1000?parsed:null;
  function change(field:keyof Start,value:string){
    setError('');
    setDraft({...start,revision:draft?.revision??revision,[field]:value});
  }
  async function commit(){
    if(!draft||pending||disabled||!validDate)return;
    setPending(true);
    try{await save({date:draft.date,time:draft.time},draft.revision);setDraft(null);setError('');}
    catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить начало сеанса.');}
    finally{setPending(false);}
  }
  return <><div className="session-heading"><div className="session-start-editor">
    <DatePicker className="session-date" aria-label="Дата сеанса" autoFocus={Boolean(onCancel)} format="DD.MM.YYYY" timeZone="Asia/Tomsk"
      value={validDate}
      disabled={disabled||pending} onUpdate={value=>change('date',value?.timeZone('Asia/Tomsk').format('DD.MM.YYYY')??'')}/>
    <SessionTimePicker value={start.time} disabled={disabled||pending} onChange={next=>change('time',next)}/>
    </div><div className="session-meta">{status}</div></div>
    {children}
    {error&&<Text role="alert" color="danger">{error}</Text>}
    {(draft||onCancel)&&<div className="session-edit-actions">
      <Button size="s" disabled={disabled||pending||!validDate||!/^([01]?\d|2[0-3]):[0-5]\d$/.test(start.time)} loading={pending} onClick={()=>void commit()}>Сохранить</Button>
      <Button size="s" view="flat" disabled={pending} onClick={()=>{setDraft(null);setError('');onCancel?.();}}>Отмена</Button>
    </div>}
  </>;
}
