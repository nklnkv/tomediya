import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {Button,Dialog} from '@gravity-ui/uikit';

type Format={key:string;label:string;size:[number,number]};
export function HtmlPoster({url,title,size,expanded=false,thumbnail}:{url:string;title:string;size:[number,number];expanded?:boolean;thumbnail?:HTMLImageElement}){
  const host=useRef<HTMLDivElement>(null);
  const preview=useRef<HTMLCanvasElement>(null);
  const [width,setWidth]=useState(0);
  const [state,setState]=useState<'loading'|'ready'|'failed'>('loading');
  useLayoutEffect(()=>{
    const element=host.current;if(!element)return;
    setWidth(element.getBoundingClientRect().width);
    const observer=new ResizeObserver(([entry])=>setWidth(entry.contentRect.width));
    observer.observe(element);return ()=>observer.disconnect();
  },[]);
  // The tile already holds the whole poster. Reuse its decoded pixels without revalidating its URL.
  useLayoutEffect(()=>{
    const canvas=preview.current;
    if(!canvas||!thumbnail)return;
    function paint(image:HTMLImageElement,target:HTMLCanvasElement){
      if(!image.naturalWidth)return;
      target.width=image.naturalWidth;target.height=image.naturalHeight;
      target.getContext('2d')?.drawImage(image,0,0);
    }
    const draw=()=>paint(thumbnail,canvas);
    if(thumbnail.complete)draw();
    else thumbnail.addEventListener('load',draw);
    return ()=>thumbnail.removeEventListener('load',draw);
  },[thumbnail]);
  useEffect(()=>{
    if(!thumbnail||state!=='loading')return;
    const timeout=setTimeout(()=>setState('failed'),20000);
    return ()=>clearTimeout(timeout);
  },[state,thumbnail]);
  async function loaded(frame:HTMLIFrameElement){
    if(!thumbnail)return;
    const doc=frame.contentDocument;
    if(doc?.URL==='about:blank')return;
    try{
      if(!doc||doc.contentType!=='text/html'||doc.URL!==frame.src)throw Error();
      await Promise.all([doc.fonts.ready,...Array.from(doc.images,img=>img.decode())]);
      if(frame.isConnected&&frame.contentDocument===doc)setState('ready');
    }catch{if(frame.isConnected)setState('failed');}
  }
  const [w,h]=size;
  const waiting=!!thumbnail&&state!=='ready';
  return <><div ref={host} className="html-poster" aria-busy={waiting&&state==='loading'} style={{aspectRatio:w+'/'+h,width:expanded?'min(76vw, '+(65*w/h)+'dvh, '+w+'px)':'100%'}}>
    {waiting&&<canvas ref={preview} aria-hidden="true"/>}
    {width>0&&state!=='failed'&&<iframe sandbox="allow-same-origin" loading={expanded?'eager':'lazy'} tabIndex={-1} title={title} src={url}
      onLoad={event=>void loaded(event.currentTarget)} style={{width:w,height:h,opacity:waiting?0:1,transform:'scale('+width/w+')'}}/>}
  </div>
  {state==='failed'&&<div className="tools" role="alert">Не удалось загрузить большую афишу.
    <Button onClick={()=>setState('loading')}>Повторить</Button></div>}</>;
}
export function PosterGallery({apps,row,template,title,version}:{apps:Format[];row:number;template:string;title:string;version:string}){
  const [selected,setSelected]=useState<Format>(),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const heading=useId();
  const thumbnail=useRef<HTMLImageElement|null>(null);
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
  return <><div className="live-gallery">{apps.map(app=><button type="button" className="live-tile" style={{'--poster-ratio':app.size[0]/app.size[1]} as import('react').CSSProperties} title={app.label} aria-label={'Открыть афишу: '+app.label} key={app.key} onClick={event=>{thumbnail.current=event.currentTarget.querySelector('img');setSelected(app);setError('');}}>
    <img loading="lazy" decoding="async" src={url(app.key,'poster-thumbnail')} width={app.size[0]} height={app.size[1]} alt={app.label}/></button>)}</div>
    <Dialog open={!!selected} onOpenChange={v=>{if(!v&&!saving)setSelected(undefined);}} hasCloseButton aria-labelledby={heading}>
      {selected&&<><Dialog.Header id={heading} caption={title+' · '+selected.label}/>
        <Dialog.Body><HtmlPoster key={url(selected.key)} url={url(selected.key)} title={title} size={selected.size} thumbnail={thumbnail.current??undefined} expanded/>
        {error&&<p role="alert">{error}</p>}</Dialog.Body>
        <Dialog.Footer textButtonApply="Скачать PNG" loading={saving} onClickButtonApply={()=>void download(selected)}/></>}
    </Dialog></>;
}
