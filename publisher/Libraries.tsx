import {CountBadge} from './CountBadge';
import React,{useEffect,useRef,useState} from 'react';
import {Button,Text,TextInput} from '@gravity-ui/uikit';
import {api} from './api';

export function Comedians(){
  const [names,setNames]=useState<string[]>([]),[status,setStatus]=useState(''),[saving,setSaving]=useState(false);
  const [query,setQuery]=useState('');
  const normalize=(s:string)=>s.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
  const visible=names.filter(name=>normalize(name).includes(normalize(query)));
  const input=useRef<HTMLInputElement>(null);
  const target=useRef<string|null>(null);
  const [versions,setVersions]=useState<Record<string,number>>({});
  function choose(name:string|null){
    target.current=name;
    input.current?.click();
  }
  useEffect(()=>{api('comedians').then(setNames).catch(e=>setStatus(e.message));},[]);
  async function upload(file:File,existing:string|null){
    setSaving(true);setStatus('');
    try{
      if(!/\.png$/i.test(file.name)||file.size>10*1024*1024)throw Error('Выберите PNG до 10 МБ.');
      const name=existing??file.name.slice(0,-4).trim();
      const bytes=await new Promise<string>((ok,no)=>{const r=new FileReader();r.onload=()=>ok(String(r.result).split(',')[1]);r.onerror=no;r.readAsDataURL(file);});
      if(existing){
        await api('replace-portrait',{name,bytes});
        setVersions(prev=>({...prev,[name]:Date.now()}));
        setStatus(name+' — фото заменено.');
      }else{
        await api('comedians',{name,bytes});setNames(await api('comedians'));setStatus(name+' — портрет сохранён, имя доступно при выборе участников сеанса.');
      }
    }catch(e){setStatus(e instanceof Error?e.message:'Ошибка загрузки');}finally{setSaving(false);}
  }
  return <section className="library portrait-library">
    <div className="section-heading"><Text as="h2" variant="header-2">Комики <CountBadge count={names.length}/></Text>
      <Button view="action" disabled={saving} onClick={()=>choose(null)}>Добавить комика</Button></div>
    <div className="portrait-toolbar"><TextInput value={query} onUpdate={setQuery} hasClear placeholder="Найти по имени" controlProps={{'aria-label':'Найти комика'}}/>
      <Text variant="caption-2" color="secondary">Для загрузки назовите PNG именем комика.</Text></div>
    <input hidden ref={input} type="file" accept="image/png" onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void upload(f,target.current);}}/>
    {status&&<p role="status">{status}</p>}
    {query&&!visible.length&&<p role="status">Комиков с таким именем не найдено.</p>}
    <div className="portrait-grid">{visible.map(name=><figure key={name}>
      <img loading="lazy" src={'/portraits/'+encodeURIComponent(name)+(versions[name]?'?v='+versions[name]:'')} alt=""/>
      <figcaption>{name}</figcaption>
      <Button view="flat" disabled={saving} size="s" aria-label={'Заменить фото — '+name} onClick={()=>choose(name)}>Заменить фото</Button>
    </figure>)}</div></section>;
}
