import {useEffect,useId,useRef,useState} from 'react';
import {Button,Dialog} from '@gravity-ui/uikit';

type Format={key:string;label:string;size:[number,number]};
export function HtmlPoster({url,title,size,expanded=false}:{url:string;title:string;size:[number,number];expanded?:boolean}){
  const host=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(0);
  useEffect(()=>{
    const element=host.current;if(!element)return;
    const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
    observer.observe(element);return ()=>observer.disconnect();
  },[]);
  const [w,h]=size;
  return <div ref={host} className="html-poster" style={{aspectRatio:w+'/'+h,width:expanded?'min(76vw, '+(65*w/h)+'dvh, '+w+'px)':'100%'}}>
    {width>0&&<iframe sandbox="allow-same-origin" loading="lazy" tabIndex={-1} title={title} src={url} style={{width:w,height:h,transform:'scale('+width/w+')'}}/>}
  </div>;
}
export function PosterGallery({apps,row,template,title,version}:{apps:Format[];row:number;template:string;title:string;version:string}){
  const [selected,setSelected]=useState<Format>(),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const heading=useId();
  function url(format:string,endpoint='live-poster'){return '/api/'+endpoint+'?'+new URLSearchParams({row:String(row),template,format,v:version});}
  async function download(app:Format){
    setSaving(true);setError('');
    try{
      const response=await fetch('/api/export-poster',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({row,template,format:app.key})});
      if(!response.ok)throw Error((await response.json()).error||'Не удалось подготовить PNG.');
      const href=URL.createObjectURL(await response.blob()),link=document.createElement('a');
      link.href=href;link.download=title+' — '+app.label+'.png';link.click();setTimeout(()=>URL.revokeObjectURL(href),30000);
    }catch(e){setError(e instanceof Error?e.message:'Ошибка скачивания');}finally{setSaving(false);}
  }
  return <><div className="live-gallery">{apps.map(app=><button type="button" className="live-tile" style={{'--poster-ratio':app.size[0]/app.size[1]} as import('react').CSSProperties} title={app.label} aria-label={'Открыть афишу: '+app.label} key={app.key} onClick={()=>{setSelected(app);setError('');}}>
    <img loading="lazy" decoding="async" src={url(app.key,'poster-thumbnail')} width={app.size[0]} height={app.size[1]} alt={app.label}/></button>)}</div>
    <Dialog open={!!selected} onOpenChange={v=>{if(!v&&!saving)setSelected(undefined);}} hasCloseButton aria-labelledby={heading}>
      {selected&&<><Dialog.Header id={heading} caption={title+' · '+selected.label}/>
        <Dialog.Body><HtmlPoster url={url(selected.key)} title={title} size={selected.size} expanded/>
        {error&&<p role="alert">{error}</p>}</Dialog.Body>
        <Dialog.Footer textButtonApply="Скачать PNG" loading={saving} onClickButtonApply={()=>void download(selected)}/></>}
    </Dialog></>;
}
