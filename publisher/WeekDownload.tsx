import {useState} from 'react';
import {Alert,Button,Text} from '@gravity-ui/uikit';
import {weekLabel} from './WeekList';

export function WeekDownload({week}:{week:number}){
  const [pending,setPending]=useState(false),[error,setError]=useState('');
  async function download(){
    setPending(true);setError('');
    try{
      const response=await fetch('/api/week-assets',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({week})});
      if(!response.ok)throw Error((await response.json()).error||'Не удалось собрать архив.');
      const name=/filename="(tmd_assets_\d{4}-\d{4}\.zip)"/.exec(response.headers.get('Content-Disposition')||'')?.[1];
      if(!name)throw Error('Сервер не вернул недельный архив.');
      const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');
      link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(e){setError(e instanceof Error?e.message:'Не удалось скачать графику.');}
    finally{setPending(false);}
  }
  return <section aria-label="Графика недели"><div className="section-heading">
    <div>
      <Text as="h2" variant="subheader-3">{weekLabel(week)}</Text>
      <Text variant="caption-2" color="secondary">Анонс в MP4 и афиши в PNG для постов и сториз</Text>
    </div>
    <Button disabled={!Number.isFinite(week)} loading={pending} onClick={()=>void download()}>Скачать графику</Button>
  </div>{error&&<Alert theme="danger" message={error}/>}</section>;
}
