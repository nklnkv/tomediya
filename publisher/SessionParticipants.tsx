import {useId,useState} from 'react';
import {Button,Label,TextInput} from '@gravity-ui/uikit';

const canonical=(name:string)=>name.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru').replaceAll('ё','е');
export function SessionParticipants({names,catalog,disabled,save,required=false}:{names:string[];catalog:string[];disabled:boolean;save:(names:string[])=>Promise<void>;required?:boolean}){
  const id=useId();
  const [query,setQuery]=useState(''),[active,setActive]=useState(-1),[open,setOpen]=useState(false);
  const [saving,setSaving]=useState(false),[error,setError]=useState('');
  const key=canonical(query),used=new Set(names.map(canonical));
  const options=key?catalog.filter(n=>!used.has(canonical(n))&&canonical(n).includes(key)).slice(0,8):[];
  const expanded=open&&options.length>0;
  async function change(next:string[],adding:boolean){
    if(saving||disabled)return;
    setSaving(true);setError('');setOpen(false);setActive(-1);
    try{await save(next);if(adding)setQuery('');}
    catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить состав.');}
    finally{setSaving(false);}
  }
  function add(raw:string){
    const value=raw.trim().replace(/\s+/g,' ');
    if(!value||names.length>=8)return;
    if(used.has(canonical(value))){setError('Этот комик уже в составе.');return;}
    void change([...names,catalog.find(n=>canonical(n)===canonical(value))||value],true);
  }
  return <div className="session-participants">
    <div className="lineup-field">
      {names.map((name,i)=><Label className="participant-chip" type="close" size="m" key={i+'-'+name} disabled={saving||disabled} closeButtonLabel={'Убрать из состава: '+name}
        onCloseClick={()=>void change(names.filter((_,index)=>index!==i),false)}>{name}</Label>)}
      {names.length<8&&<div className="lineup-entry">
        <TextInput id={id} autoComplete="off" controlProps={{role:'combobox','aria-label':'Добавить комика','aria-autocomplete':'list','aria-expanded':expanded,
          'aria-required':required&&!names.length,'aria-controls':expanded?id+'-list':undefined,'aria-activedescendant':expanded&&active>=0?id+'-'+active:undefined}}
          readOnly={saving} disabled={disabled} placeholder={required&&!names.length?'Укажите комика':'Добавить комика'} value={query} onFocus={()=>setOpen(true)} onBlur={()=>setOpen(false)}
          endContent={key&&<Button size="s" view="flat" disabled={disabled||saving} aria-label={'Добавить в состав: '+query} onMouseDown={e=>e.preventDefault()} onClick={()=>add(query)}>+</Button>}
          onUpdate={value=>{setQuery(value);setOpen(true);setActive(-1);setError('');}}
          onKeyDown={e=>{
            if(saving||e.nativeEvent.isComposing)return;
            if(e.key==='Escape'){setOpen(false);setActive(-1);}
            if(options.length&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();setOpen(true);setActive(i=>e.key==='ArrowDown'?(i+1)%options.length:(i<=0?options.length-1:i-1));}
            if(e.key==='Enter'){e.preventDefault();add(expanded&&active>=0?options[active]:query);}
          }}/>
        {expanded&&<ul id={id+'-list'} role="listbox" aria-label="Подсказки участников">{options.map((n,i)=><li key={n} role="option" id={id+'-'+i} aria-selected={i===active}
          onMouseDown={e=>e.preventDefault()} onClick={()=>add(n)}>{n}</li>)}</ul>}
      </div>}
    </div>{error&&<small role="alert">{error}</small>}
  </div>;
}
