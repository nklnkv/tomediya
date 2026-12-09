import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Icon,Spin} from '@gravity-ui/uikit';
import {Grip} from '@gravity-ui/icons';
import {api} from './api';

type Entry={key:string;title:string};
type Order={items:Entry[];revision:string};

export function ImportantOrder({onRemoved}:{onRemoved:()=>void}){
  const [order,setOrder]=useState<Order>();
  const [moving,setMoving]=useState<string>();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const drag=useRef<{key:string;original:Order;items:Entry[]}|null>(null);
  useEffect(()=>{
    let live=true;
    api('important-order').then(result=>{if(live)setOrder(result);})
      .catch(e=>{if(live)setError(e.message);});
    return ()=>{live=false;};
  },[]);
  async function save(original:Order,items:Entry[],removeKey?:string){
    if(!removeKey&&items.every((item,i)=>item.key===original.items[i].key))return;
    setSaving(true);setError('');setOrder({...original,items});
    try{
      const change=removeKey?{removeKey}:{keys:items.map(item=>item.key)};
      setOrder(await api('important-order',{...change,revision:original.revision}));
      if(removeKey)onRemoved();
    }
    catch(e){
      setError(e instanceof Error?e.message:'Не удалось сохранить изменения.');
      setOrder(await api('important-order').catch(()=>original));
    }finally{setSaving(false);}
  }
  function shift(items:Entry[],from:number,to:number){
    const next=items.slice();
    next.splice(to,0,...next.splice(from,1));
    return next;
  }
  return <section className="important-order" aria-label="Важные мероприятия">
    {error&&<Alert theme="danger" message={error}/>}
    {!order&&!error&&<Spin size="s"/>}
    {order&&!order.items.length&&<p>Пока нет важных мероприятий.</p>}
    {order&&<ol aria-label="Порядок на сайте" aria-busy={saving}
      onPointerMove={e=>{
        const state=drag.current;
        if(!state||!e.currentTarget.hasPointerCapture(e.pointerId))return;
        if(e.clientY<54)window.scrollBy(0,-28);
        else if(e.clientY>window.innerHeight-54)window.scrollBy(0,28);
        const others=Array.from(e.currentTarget.children).filter(el=>el.getAttribute('data-key')!==state.key);
        const before=others.findIndex(el=>{const box=el.getBoundingClientRect();return e.clientY<box.top+box.height/2;});
        const to=before<0?others.length:before,from=state.items.findIndex(item=>item.key===state.key);
        if(to===from)return;
        state.items=shift(state.items,from,to);
        setOrder({...state.original,items:state.items});
      }}
      onPointerUp={e=>{
        const state=drag.current;
        if(!state||!e.currentTarget.hasPointerCapture(e.pointerId))return;
        drag.current=null;setMoving(undefined);void save(state.original,state.items);
      }}
      onLostPointerCapture={()=>{
        if(drag.current){setOrder(drag.current.original);drag.current=null;setMoving(undefined);}
      }}>
      {order.items.map((item,index)=><li key={item.key} data-key={item.key} className={moving===item.key?'moving':''}>
        <button type="button" className="order-grip" aria-label={'Переместить '+item.title}
          title="Перетащите или используйте стрелки вверх и вниз" disabled={saving||order.items.length<2}
          onPointerDown={e=>{
            if(e.button!==0||drag.current)return;
            e.currentTarget.closest('ol')!.setPointerCapture(e.pointerId);
            drag.current={key:item.key,original:order,items:order.items};setMoving(item.key);
          }}
          onKeyDown={e=>{
            if(drag.current||!['ArrowUp','ArrowDown'].includes(e.key))return;
            e.preventDefault();
            const to=index+(e.key==='ArrowUp'?-1:1);
            if(to>=0&&to<order.items.length)void save(order,shift(order.items,index,to));
          }}><Icon data={Grip} size={18}/></button>
        <span className="important-event-title">{item.title}</span>
        <Button size="s" view="flat-secondary" disabled={saving||Boolean(moving)} aria-label={'Убрать из важных: '+item.title}
          onClick={()=>void save(order,order.items.filter(entry=>entry.key!==item.key),item.key)}>Убрать из важных</Button>
      </li>)}
    </ol>}
    {error&&!order&&<Button onClick={()=>void api('important-order').then(result=>{setOrder(result);setError('');}).catch(e=>setError(e.message))}>Повторить</Button>}
  </section>;
}
