import {useRef,useState} from 'react';
import {Alert,Button,Dialog,Text,TextInput} from '@gravity-ui/uikit';
import {Choice} from './Choice';
import {api} from './api';

type Variant={file:string;label:string;size:number[];key:string;replace:boolean;candidates:{key:string;label:string}[]};
type Report={plan:Variant[];revision:string};
function readArchive(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onerror=()=>reject(Error('Не удалось прочитать ZIP.'));
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(file);
  });
}
export function TemplateImport({entry,onClose,onSaved}:{entry:string;onClose:()=>void;onSaved:()=>Promise<void>}){
  const picker=useRef<HTMLInputElement>(null);
  const [name,setName]=useState(entry),[archive,setArchive]=useState(''),[fileName,setFileName]=useState('');
  const [report,setReport]=useState<Report>(),[choices,setChoices]=useState<Record<string,string>>({});
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function check(file:File){
    setBusy(true);setError('');setReport(undefined);setChoices({});setFileName(file.name);
    try{
      if(file.size>18_000_000)throw Error('Выберите ZIP до 18 МБ.');
      const bytes=await readArchive(file);
      const title=entry||name.trim()||file.name.replace(/\.zip$/i,'');
      setName(title);setArchive(bytes);
      setReport(await api('template-manage',{action:'bundle',key:entry,name:title,archive:bytes}));
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function save(){
    if(!report||busy)return;
    setBusy(true);setError('');
    try{
      await api('template-manage',{action:'bundle',key:entry,name,archive,apply:true,choices,revision:report.revision});
      await onSaved();onClose();
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)onClose();}} aria-labelledby="zip-title">
    <Dialog.Header id="zip-title" caption={entry?'Обновить шаблон «'+entry+'»':'Новый шаблон из ZIP'}/>
    <Dialog.Body><div className="template-form">
      {!entry&&<TextInput label="Название в каталоге" value={name} onUpdate={setName} disabled={busy}/>}
      <Button href="/figma-template-plugin.zip" download="tomediya-figma-plugin.zip" view="flat">Скачать плагин для Figma</Button>
      <Button disabled={busy} onClick={()=>picker.current?.click()}>Выбрать ZIP</Button>
      <input hidden ref={picker} type="file" accept=".zip,application/zip" disabled={busy} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void check(f);}}/>
      {report&&<><Text variant="subheader-2">{fileName}</Text>{report.plan.map(v=>{
        const target=choices[v.file]??v.key;
        return <div key={v.file}><Text>{v.label} · {v.size.join(' × ')} px</Text>
          {v.candidates.length>1?<Choice label="Назначение" value={target} onChange={value=>setChoices(prev=>({...prev,[v.file]:value}))}
            options={[...v.candidates.map(c=>({value:c.key,content:c.label})),{value:'new',content:'Добавить отдельный формат'}]}/>:
            <div><Text color="secondary">{v.replace?'Обновить':'Добавить'} · {v.candidates[0]?.label||v.label}</Text></div>}
        </div>;})}</>}
      {error&&<Alert theme="danger" message={error}/>}
    </div></Dialog.Body>
    <Dialog.Footer textButtonApply="Сохранить комплект" textButtonCancel="Отмена" loading={busy}
      propsButtonApply={{disabled:!report||!name.trim()||report.plan.some(v=>!(choices[v.file]??v.key))}}
      propsButtonCancel={{disabled:busy}} onClickButtonApply={()=>void save()} onClickButtonCancel={onClose}/>
  </Dialog>;
}
