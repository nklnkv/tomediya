import {TemplateImport} from './TemplateImport';
import {CountBadge} from './CountBadge';
import {HtmlPoster} from './PosterGallery';
import React,{useRef,useState} from 'react';
import {Alert,Button,Dialog,Icon,Text,TextInput,Tooltip} from '@gravity-ui/uikit';
import {ArrowRotateRight,Pencil,Plus,TrashBin} from '@gravity-ui/icons';
import {Choice} from './Choice';
import {api} from './api';

type Application={key:string;label:string;size:[number,number]};
export type Template={key:string;id?:string;applications:Application[];photoFormats?:string[];groupPhoto?:boolean;portraitSlots?:number;siteLayout?:string;hasBanner?:boolean;hasOpenGraph?:boolean;webFormats?:string[]};
const formatSizes={qtickets:[640,379],post:[1080,1350],story:[1080,1920]};
function downloadExample(format:keyof typeof formatSizes){
  const [w,h]=formatSizes[format];
  const html='<style>*{box-sizing:border-box}body{margin:0}.poster{position:relative;overflow:hidden;font-family:Martian,sans-serif}.headline{position:absolute;display:flex;flex-direction:column;white-space:pre-wrap;overflow-wrap:anywhere}.label{position:absolute}</style><main class="poster" style="width:'+w+'px;height:'+h+'px;background:#181819;color:#f0eee3"><section class="headline" style="left:5%;bottom:10%;width:75%;gap:8px"><p data-field="description" style="margin:0;font-size:'+Math.round(w*.035)+'px">Короткое описание</p><h1 data-field="name" style="margin:0;font-size:'+Math.round(w*.055)+'px">Название мероприятия</h1></section><span class="label" data-field="time" style="right:5%;top:5%"></span><span class="label" data-field="date" style="left:5%;top:5%"></span></main>';
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([html],{type:'text/html'}));a.download=format+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
type Action='create'|'rename'|'delete'|'application';
const names:Record<string,string>={qtickets:'Qtickets',post:'Пост',story:'Сторис',extra:'Другой формат'};
const captions:Record<Action,string>={create:'Добавить шаблон',rename:'Переименовать шаблон',delete:'Удалить шаблон',application:'Добавить вариант применения'};

export function Templates({entries,refresh,onChange}:{
  entries:Template[];refresh:()=>Promise<void>;onChange:(oldName:string,newName?:string)=>void;
}){
  const [query,setQuery]=useState('');
  const normalize=(text:string)=>text.trim().toLocaleLowerCase('ru').replaceAll('ё','е');
  const visible=entries.filter(entry=>normalize(entry.key).includes(normalize(query)));
  const [importEntry,setImportEntry]=useState<string|null>(null);
  const [dialog,setDialog]=useState<{action:Action;entry?:Template;replace?:Application}|null>(null);
  const [preview,setPreview]=useState<{entry:Template;app:Application}|null>(null);
  const [name,setName]=useState(''),[format,setFormat]=useState('post'),[label,setLabel]=useState('');
  const [width,setWidth]=useState('1080'),[height,setHeight]=useState('1080');
  const [file,setFile]=useState<File>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
  const picker=useRef<HTMLInputElement>(null);
  const upload=dialog?.action==='create'||dialog?.action==='application';
  function open(action:Action,entry?:Template,replace?:Application){
    setName(action==='rename'?entry!.key:'');setLabel('');setWidth('1080');setHeight('1080');
    setFormat(replace?.key||['post','story','qtickets'].find(f=>!entry?.applications.some(a=>a.key===f))||'extra');
    setFile(undefined);setError('');setStatus('');setDialog({action,entry,replace});
  }
  async function save(){
    if(!dialog||busy)return;
    const {action,entry}=dialog;
    setBusy(true);setError('');
    try{
      if(upload&&(!file||file.size>2_000_000))throw Error('Выберите HTML-файл до 2 МБ.');
      const result=await api('template-manage',{action,key:entry?.key,name,format,label,size:[Number(width),Number(height)],html:upload?await file!.text():undefined});
      if(entry&&action==='rename')onChange(entry.key,result.key);
      if(entry&&action==='delete')onChange(entry.key);
      setDialog(null);setQuery('');
      await refresh();
      setStatus(action==='delete'?'Шаблон удалён.':action==='rename'?'Название обновлено в каталоге и расписании.':'Шаблон сохранён.');
    }catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить изменения.');}
    finally{setBusy(false);}
  }
  const available=Object.keys(names).filter(f=>!dialog?.entry?.applications.some(a=>a.key===f));
  function show(entry:Template,app:Application){setPreview({entry,app});}
  return <section className="library template-library">
    <div className="template-heading"><Text as="h2" variant="header-2">Шаблоны афиш <CountBadge count={entries.length}/></Text>
      <div className="tools"><Button onClick={()=>setImportEntry('')}>Импорт ZIP</Button><Button view="action" onClick={()=>open('create')}>Добавить шаблон</Button></div></div>
    {entries.length>0&&<TextInput className="template-search" value={query} onUpdate={setQuery} hasClear
      placeholder="Найти шаблон" controlProps={{'aria-label':'Найти шаблон'}}/>}
    {entries.length>0&&!visible.length&&<p role="status">Шаблонов с таким названием нет.</p>}
    {status&&<div role="status">{status}</div>}
    {!dialog&&error&&<Alert theme="danger" message={error}/>}
    {!entries.length&&<Text color="secondary">В каталоге пока нет шаблонов.</Text>}
    <ul className="template-list">{visible.map(entry=><li key={entry.key}>
      <div className="template-heading"><Text as="h3" variant="subheader-2">{entry.key}</Text>
        <div className="tools"><Tooltip content="Обновить из ZIP"><Button className="photo-refresh" aria-label={'Обновить из ZIP шаблон «'+entry.key+'»'} onClick={()=>setImportEntry(entry.key)}><Icon data={ArrowRotateRight} size={16}/></Button></Tooltip><Button view="flat" title="Переименовать шаблон" aria-label={'Переименовать шаблон «'+entry.key+'»'} onClick={()=>open('rename',entry)}><Icon data={Pencil}/></Button>
        <Button view="flat-danger" title="Удалить шаблон" aria-label={'Удалить шаблон «'+entry.key+'»'} onClick={()=>open('delete',entry)}><Icon data={TrashBin}/></Button></div></div>
      <div className="tools">{entry.applications.map(app=><Button key={app.key} onClick={()=>show(entry,app)}>{app.label}</Button>)}
        {(entry.siteLayout||entry.webFormats?.includes('site'))&&<Button onClick={()=>show(entry,{key:'site',label:'Блок сайта',size:[375,210]})}>Блок сайта</Button>}
        {entry.hasOpenGraph&&<Button onClick={()=>show(entry,{key:'opengraph',label:'Open Graph',size:[1200,630]})}>Open Graph</Button>}
        {entry.hasBanner&&<Button onClick={()=>show(entry,{key:'banner',label:'Баннер мероприятия',size:[344,115]})}>Баннер мероприятия</Button>}
        <Button onClick={()=>show(entry,{key:'important',label:'Важное мероприятие',size:[140,140]})}>Важное мероприятие</Button>
        <Button view="flat" title="Добавить вариант применения" aria-label={'Добавить вариант применения для «'+entry.key+'»'} onClick={()=>open('application',entry)}><Icon data={Plus}/></Button></div>
    </li>)}</ul>
    {importEntry!==null&&<TemplateImport entry={importEntry} onClose={()=>setImportEntry(null)} onSaved={async()=>{setQuery('');await refresh();setStatus('Комплект сохранён.');}}/>}
    <Dialog open={!!dialog} onOpenChange={v=>{if(!v&&!busy)setDialog(null);}} aria-labelledby="template-action-title">
      {dialog&&<><Dialog.Header id="template-action-title" caption={dialog.replace?'Заменить макет':captions[dialog.action]}/>
      <Dialog.Body><div className="template-form">
        {dialog.entry&&<Text variant="subheader-2">{dialog.entry.key}</Text>}
        {(dialog.action==='create'||dialog.action==='rename')&&<TextInput label="Название" value={name} onUpdate={setName}/>}
        {dialog.action==='rename'&&<Text color="secondary">Название обновится в мероприятиях, использующих этот шаблон.</Text>}
        {dialog.action==='delete'&&<Text>Удалить шаблон и его варианты применения из каталога? Готовые афиши сохранятся.</Text>}
        {upload&&<>
          {dialog.replace?<Text>{dialog.replace.label} · {dialog.replace.size.join(' × ')} px</Text>:
            <Choice label="Вариант применения" value={format} onChange={setFormat} options={available.map(value=>({value,content:names[value]}))}/>}
          {format==='extra'?<>
            <TextInput label="Название формата" value={label} onUpdate={setLabel}/>
            <div className="tools"><TextInput label="Ширина, px" value={width} onUpdate={setWidth}/><TextInput label="Высота, px" value={height} onUpdate={setHeight}/></div>
          </>:Object.hasOwn(formatSizes,format)&&<Button view="flat" onClick={()=>downloadExample(format as keyof typeof formatSizes)}>Скачать заготовку · {formatSizes[format as keyof typeof formatSizes].join(' × ')}</Button>}
          <Text color="secondary">Загрузите HTML с полем data-field="name". Для фотографии используйте {'{{PHOTO}}'}.</Text>
          <input ref={picker} type="file" accept=".html,text/html" hidden onChange={e=>{setFile(e.target.files?.[0]);e.target.value='';}}/>
          <div className="tools"><Button onClick={()=>picker.current?.click()}>Выбрать HTML</Button><Text>{file?.name}</Text></div>
        </>}
        {error&&<div role="alert"><Alert theme="danger" message={error}/></div>}
      </div></Dialog.Body>
      <Dialog.Footer textButtonApply={dialog.action==='delete'?'Удалить':'Сохранить'} textButtonCancel="Отмена"
        preset={dialog.action==='delete'?'danger':'default'} loading={busy} propsButtonCancel={{disabled:busy}}
        propsButtonApply={{disabled:busy||(upload&&!file)||(['create','rename'].includes(dialog.action)&&!name.trim())||(upload&&format==='extra'&&!label.trim())}}
        onClickButtonCancel={()=>setDialog(null)} onClickButtonApply={()=>void save()}/></>}
    </Dialog>
    <Dialog open={!!preview} onOpenChange={v=>{if(!v)setPreview(null);}} aria-labelledby="application-preview-title">
      {preview&&<><Dialog.Header id="application-preview-title" caption={preview.entry.key+' · '+preview.app.label}/>
        <Dialog.Body><div className="template-form">
          {preview.app.key==='banner'?<iframe sandbox="" title={preview.entry.key+' · Баннер мероприятия'}
            style={{width:344,maxWidth:'100%',height:'auto',aspectRatio:'344 / 115',border:0}}
            src={'/api/web-template?'+new URLSearchParams({key:preview.entry.key,format:'banner'})}/>:preview.app.key==='important'?<iframe className="important-layout-preview" title={preview.entry.key+' · Важное мероприятие'}
            src={'/event-cards/?'+new URLSearchParams({format:'important',template:preview.entry.siteLayout||'basic',title:preview.entry.key,...(preview.entry.webFormats?.includes('important')?{imported:preview.entry.key}:{})})}/>:preview.app.key==='site'?<div className="site-layout-frame"><iframe className="site-layout-preview" title={preview.entry.key+' · Блок сайта'}
            src={'/event-cards/?'+new URLSearchParams({title:preview.entry.key,template:preview.entry.siteLayout||'basic',...(preview.entry.webFormats?.includes('site')?{imported:preview.entry.key}:{})})}/></div>:<HtmlPoster expanded title={preview.entry.key+' · '+preview.app.label} size={preview.app.size}
              url={'/api/template-preview?'+new URLSearchParams({key:preview.entry.key,format:preview.app.key})}/>}
          <Text color="secondary">{preview.app.key==='important'?'Иконка · ':''}{preview.app.size.join(' × ')} px</Text>
          {!['site','important','banner','opengraph'].includes(preview.app.key)&&<Button onClick={()=>{open('application',preview.entry,preview.app);setPreview(null);}}>Заменить HTML</Button>}
        </div></Dialog.Body></>}
    </Dialog>
  </section>;
}

