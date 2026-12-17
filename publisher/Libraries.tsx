import {PanelLoading} from './PanelLoading';
import {CountBadge} from './CountBadge';
import {useEffect,useRef,useState} from 'react';
import {Button,Icon,Label,Text,TextArea,TextInput} from '@gravity-ui/uikit';
import {ArrowLeft,Plus,Person} from '@gravity-ui/icons';
import {api} from './api';

type Profile={id:string;photoVersion:string|null;name:string;alias:string;youtube:string;telegram:string;description:string;archived:boolean;revision:number};
const empty={name:'',alias:'',youtube:'',telegram:'',description:'',archived:false};
const normalize=(s:string)=>s.toLocaleLowerCase('ru').replaceAll('ё','е').trim();
const photo=(p:Profile,size:320|800)=>'/portraits/'+p.id+'/'+p.photoVersion+'/'+size+'.webp';
const catalog=(archived:boolean)=>archived?'#comedians/archive':'#comedians';
const errorMessage=(e:unknown)=>e instanceof Error?e.message:'Не удалось сохранить изменения.';

type EditGuard={dirty:React.RefObject<boolean>};
function ProfileEditor({profile,onSave,dirty}:EditGuard&{profile?:Profile;onSave:(p:Profile)=>void}){
  const [draft,setDraft]=useState(profile??empty);
  const [image,setImage]=useState('');
  const [error,setError]=useState(''),[saved,setSaved]=useState(false),[busy,setBusy]=useState(false);
  const fileInput=useRef<HTMLInputElement>(null);
  const initial=profile??empty;
  const changed=Boolean(image)||Object.keys(empty).some(k=>draft[k as keyof typeof empty]!==initial[k as keyof typeof empty]);
  useEffect(()=>{
    if(!changed)return;
    dirty.current=true;
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
    window.addEventListener('beforeunload',warn);
    return ()=>{dirty.current=false;window.removeEventListener('beforeunload',warn);};
  },[dirty,changed]);
  function change(field:keyof typeof empty,value:string){
    setDraft(prev=>({...prev,[field]:value}));setError('');setSaved(false);
  }
  async function pick(file:File){
    setError('');setSaved(false);
    if(!/\.png$/i.test(file.name)||file.size>10*1024*1024){setError('Выберите PNG до 10 МБ.');return;}
    setBusy(true);
    try{
      const data=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(String(reader.result));
        reader.onerror=()=>reject(Error('Не удалось прочитать файл.'));
        reader.readAsDataURL(file);
      });
      setImage(data);
      if(!draft.name.trim())change('name',file.name.slice(0,-4).trim());
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  async function save(){
    if(busy||!changed)return;
    setBusy(true);setError('');setSaved(false);
    try{
      const updated:Profile=await api('comedian-profiles',{...draft,bytes:image?image.split(',')[1]:undefined});
      setDraft(updated);setImage('');setSaved(true);onSave(updated);
    }catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  const src=image||(profile?.photoVersion&&photo(profile,800));
  const alias=draft.alias.trim().toLowerCase();
  return <section className="library portrait-library">
    <div className="section-heading">
      <Button view="flat" href={catalog(draft.archived)} disabled={busy}><Icon data={ArrowLeft}/>К списку комиков</Button>
      {draft.archived&&<Label>В архиве</Label>}
    </div>
    <form className="comic-editor" onSubmit={e=>{e.preventDefault();void save();}}>
      <div className="comic-portrait">
        <div className="comic-photo">{src?<img decoding="async" src={src} alt="Портрет комика"/>:<Icon data={Person} size={48}/>}</div>
        <div className="comic-upload">
          <input hidden ref={fileInput} type="file" accept="image/png" onChange={e=>{
            const file=e.target.files?.[0];e.target.value='';if(file)void pick(file);
          }}/>
          <Button type="button" disabled={busy} onClick={()=>fileInput.current?.click()}>{src?'Заменить фото':'Добавить фото'}</Button>
          <Text variant="caption-2" color="secondary">PNG до 10 МБ и 16 Мп</Text>
          {image&&<Button type="button" size="s" view="flat" disabled={busy} onClick={()=>{setImage('');setError('');}}>Отменить выбор</Button>}
        </div>
      </div>
      <div className="comic-fields">
        <Text as="h2" variant="header-2">{profile?'Профиль комика':'Новый комик'}</Text>
        <label>Имя<TextInput size="l" value={draft.name} disabled={busy} onUpdate={v=>change('name',v)}
          controlProps={{required:true,maxLength:100,'aria-label':'Имя'}}/></label>
        <label>Алиас<TextInput size="l" value={draft.alias} disabled={busy} placeholder="Создастся из имени" onUpdate={v=>change('alias',v)}
          controlProps={{required:Boolean(profile),maxLength:63,autoCapitalize:'none',spellCheck:false,'aria-label':'Алиас'}}/>
          <Text variant="caption-2" color="secondary">{alias?'Будущий адрес — '+alias+'.tomediya.ru':'Латинские буквы, цифры и дефисы'}</Text>
        </label>
        <label>Описание<TextArea size="l" minRows={5} maxRows={12} value={draft.description} disabled={busy}
          controlProps={{maxLength:5000,'aria-label':'Описание'}} onUpdate={v=>change('description',v)}/></label>
        <div className="comic-links">{(['youtube','telegram'] as const).map(key=>{
          const title=key==='youtube'?'YouTube':'Telegram';
          return <label key={key}>{title}<TextInput size="l" value={draft[key]} disabled={busy}
            placeholder={key==='youtube'?'https://youtube.com/@…':'https://t.me/…'} onUpdate={v=>change(key,v)}
            controlProps={{maxLength:1024,autoCapitalize:'none',spellCheck:false,'aria-label':title}}/></label>;
        })}</div>
        {error&&<Text color="danger" role="alert">{error}</Text>}
        <div className="tools">
          <Button size="l" type="submit" view="action" loading={busy} disabled={!changed||!draft.name.trim()||(!profile&&!image)}>
            {profile?'Сохранить изменения':'Создать профиль'}
          </Button>
          {saved&&<Text color="positive" role="status">Изменения сохранены</Text>}
        </div>
      </div>
    </form>
  </section>;
}

export function Comedians({page,onRename,onCreate,dirty}:EditGuard&{page:string;onRename:()=>void;onCreate:(id:string)=>void}){
  const [profiles,setProfiles]=useState<Profile[]>(),[error,setError]=useState(''),[pending,setPending]=useState('');
  const [query,setQuery]=useState(''),[status,setStatus]=useState('');
  function load(){
    setError('');
    api('comedian-profiles').then(setProfiles).catch(e=>setError(e.message));
  }
  useEffect(load,[]);
  useEffect(()=>{setStatus('');window.scrollTo(0,0);},[page]);
  if(!profiles)return <section className="library portrait-library">{error?<div className="tools" role="alert">{error}<Button onClick={load}>Повторить</Button></div>:<PanelLoading label="Загрузка комиков" portraits/>}</section>;
  const archived=page==='archive';
  const activeCount=profiles.filter(p=>!p.archived).length;
  function update(profile:Profile){
    setProfiles(prev=>[...(prev??[]).filter(p=>p.id!==profile.id),profile].sort((a,b)=>a.name.localeCompare(b.name,'ru')));
  }
  if(page&&!archived){
    const profile=profiles.find(p=>p.id===page);
    if(!profile&&page!=='new')return <section className="library">Комик не найден.<Button href="#comedians">К списку комиков</Button></section>;
    return <ProfileEditor key={page} dirty={dirty} profile={profile} onSave={updated=>{
      update(updated);
      if(!profile){setQuery('');onCreate(updated.id);}
      else if(profile.name!==updated.name)onRename();
    }}/>;
  }
  const visible=profiles.filter(p=>p.archived===archived&&normalize(p.name+' '+p.alias).includes(normalize(query)));
  async function toggle(profile:Profile){
    setPending(profile.id);setError('');setStatus('');
    try{
      update(await api('comedian-profiles',{...profile,archived:!profile.archived}));
      setStatus(profile.name+(profile.archived?' — снова в активных.':' — в архиве.'));
    }catch(e){setError(errorMessage(e));}finally{setPending('');}
  }
  return <section className="library portrait-library">
    <div className="section-heading"><Text as="h2" variant="header-2">Комики <CountBadge count={profiles.length}/></Text>
      <Button view="action" href="#comedians/new"><Icon data={Plus}/>Добавить комика</Button></div>
    <div className="portrait-toolbar">
      <div className="tools">{[false,true].map(a=><Button key={String(a)} href={catalog(a)} view={archived===a?'normal':'flat'}
        aria-current={archived===a?'page':undefined}>{a?'Архив':'Активные'} <CountBadge count={a?profiles.length-activeCount:activeCount}/></Button>)}</div>
      <TextInput value={query} onUpdate={setQuery} hasClear placeholder="Найти по имени или алиасу" controlProps={{'aria-label':'Найти комика'}}/>
    </div>
    {archived&&<Text color="secondary">Комики из архива остаются в прежних составах и скрыты из подсказок при добавлении участников.</Text>}
    {error&&<Text color="danger" role="alert">{error}</Text>}
    {status&&<p role="status">{status}</p>}
    {!visible.length&&<p>{query?'Ничего не найдено.':archived?'Архив пуст.':'Добавьте первого комика.'}</p>}
    <div className="portrait-grid">{visible.map(p=><div className="comic-card" key={p.id}>
      <a href={'#comedians/'+p.id}>
        <span className="comic-photo">{p.photoVersion
          ?<img loading="lazy" decoding="async" width={320} height={320} src={photo(p,320)} alt=""/>
          :<Icon data={Person} size={32}/>}</span>
        <strong>{p.name}</strong>
      </a>
      <Button view="flat-secondary" disabled={Boolean(pending)} loading={pending===p.id}
        aria-label={(archived?'Вернуть из архива — ':'В архив — ')+p.name} onClick={()=>void toggle(p)}>
        {archived?'Вернуть из архива':'В архив'}
      </Button>
    </div>)}</div>
  </section>;
}
