import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Icon,Text} from '@gravity-ui/uikit';
import {Grip,Xmark} from '@gravity-ui/icons';
import {PanelLoading} from './PanelLoading';
import {api} from './api';

type Entry={key:string;title:string};
type Order={items:Entry[];revision:string};
type Drag={
  list:HTMLOListElement;pointer:number;from:number;to:number;start:number;y:number;
  boxes:DOMRect[];frame:number;delta?:number;
};

function shift(items:Entry[],from:number,to:number){
  const next=items.slice();
  next.splice(to,0,...next.splice(from,1));
  return next;
}

export function ImportantOrder({onRemoved}:{onRemoved:()=>void}){
  const [order,setOrder]=useState<Order>();
  const [moving,setMoving]=useState<{from:number;to:number}>();
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  const drag=useRef<Drag|null>(null);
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
  function stop(){
    const state=drag.current;
    if(!state)return;
    drag.current=null;
    cancelAnimationFrame(state.frame);
    if(state.list.hasPointerCapture(state.pointer))state.list.releasePointerCapture(state.pointer);
    setMoving(undefined);
  }
  useEffect(()=>{
    function escape(event:KeyboardEvent){if(event.key==='Escape')stop();}
    window.addEventListener('keydown',escape);
    window.addEventListener('blur',stop);
    window.addEventListener('resize',stop);
    return ()=>{
      window.removeEventListener('keydown',escape);
      window.removeEventListener('blur',stop);
      window.removeEventListener('resize',stop);
      if(drag.current)cancelAnimationFrame(drag.current.frame);
    };
  },[]);
  // Hit-test against the original slots, never the moving, animated rows.
  function position(d:Drag){
    const {list,boxes,from}=d,box=boxes[from];
    const delta=Math.max(boxes[0].top-box.top,Math.min(boxes.at(-1)!.bottom-box.bottom,d.y+window.scrollY-d.start));
    if(d.delta===delta)return;
    d.delta=delta;
    let to=from;
    while(to>0&&box.top+delta<boxes[to-1].top+boxes[to-1].height/2)to--;
    while(to<boxes.length-1&&box.bottom+delta>boxes[to+1].bottom-boxes[to+1].height/2)to++;
    list.style.setProperty('--drag-y',delta+'px');
    if(to!==d.to){
      d.to=to;
      const slot=to>from?boxes[to].bottom-box.height:boxes[to].top;
      list.style.setProperty('--drop-y',slot-boxes[0].top+'px');
      setMoving({from,to});
    }
  }
  function track(){
    const d=drag.current;
    if(!d)return;
    const edge=64;
    const distance=d.y<edge?d.y-edge:Math.max(0,d.y-window.innerHeight+edge);
    if(distance&&d.y!==d.start-window.scrollY)window.scrollBy(0,Math.sign(distance)*Math.ceil(Math.min(14,Math.abs(distance)/4)));
    position(d);
    d.frame=requestAnimationFrame(track);
  }
  function start(e:React.PointerEvent<HTMLLIElement>,index:number){
    if(!order||saving||order.items.length<2||e.button!==0||!e.isPrimary||drag.current)return;
    const target=e.target as Element;
    if(target.closest('.order-remove')||(e.pointerType==='touch'&&!target.closest('.order-grip')))return;
    const list=e.currentTarget.closest('ol')!;
    const boxes=Array.from(list.children,el=>el.getBoundingClientRect());
    const gap=boxes[1].top-boxes[0].bottom;
    list.setPointerCapture(e.pointerId);
    list.style.setProperty('--slot-height',boxes[index].height+'px');
    list.style.setProperty('--row-shift',boxes[index].height+gap+'px');
    drag.current={list,pointer:e.pointerId,from:index,to:-1,y:e.clientY,start:e.clientY+window.scrollY,boxes,frame:0};
    position(drag.current);
    drag.current.frame=requestAnimationFrame(track);
  }
  return <section className="important-order" aria-label="Важные мероприятия">
    {error&&<Alert theme="danger" message={error}/>}
    {!order&&!error&&<PanelLoading label="Загрузка важных мероприятий"/>}
    {order&&!order.items.length&&<p>Пока нет важных мероприятий. Включите «Важное мероприятие» в карточке события.</p>}
    {order&&order.items.length>0&&<>
      <div className="section-heading">
        <Text as="h2" variant="subheader-3">Порядок на сайте</Text>
        <Text role="status" color="secondary">{saving?'Сохраняю…':moving?'Позиция '+(moving.to+1)+' из '+order.items.length:
          order.items.length>1?'Потяните за точки слева, чтобы изменить порядок.':''}</Text>
      </div>
      <ol aria-label="Порядок на сайте" aria-busy={saving} className={moving?'sorting':''}
        onPointerMove={e=>{
          const d=drag.current;
          if(!d||d.pointer!==e.pointerId)return;
          d.y=e.clientY;position(d);
        }}
        onPointerUp={e=>{
          const d=drag.current;
          if(!d||d.pointer!==e.pointerId)return;
          d.y=e.clientY;position(d);stop();
          void save(order,shift(order.items,d.from,d.to));
        }}
        onLostPointerCapture={e=>{if(drag.current?.pointer===e.pointerId&&e.target===e.currentTarget)stop();}}
        onPointerCancel={e=>{if(drag.current?.pointer===e.pointerId)stop();}}>
        {order.items.map((item,index)=>{
          const active=moving?.from===index;
          const offset=moving&&index>moving.from&&index<=moving.to?-1:moving&&index<moving.from&&index>=moving.to?1:0;
          const rank=moving&&active?moving.to:index+offset;
          return <li key={item.key} data-key={item.key} onPointerDown={e=>start(e,index)}
            className={active?'moving':offset<0?'move-up':offset>0?'move-down':''}>
            <button type="button" className="order-grip" aria-label={'Переместить '+item.title}
              title="Перетащите или используйте стрелки вверх и вниз" aria-disabled={saving} disabled={order.items.length<2}
              onKeyDown={e=>{
                if(!['ArrowUp','ArrowDown'].includes(e.key))return;
                e.preventDefault();
                if(drag.current||saving)return;
                const to=index+(e.key==='ArrowUp'?-1:1);
                if(to>=0&&to<order.items.length)void save(order,shift(order.items,index,to));
              }}><Icon data={Grip} size={20}/></button>
            <span className="order-rank" aria-hidden="true">{rank+1}</span>
            <span className="important-event-title">{item.title}</span>
            <Button className="order-remove" view="flat-secondary" disabled={saving||Boolean(moving)}
              title="Убрать из важных" aria-label={'Убрать из важных: '+item.title}
              onClick={()=>void save(order,order.items.filter(entry=>entry.key!==item.key),item.key)}>
              <Icon data={Xmark}/><span>Убрать из важных</span>
            </Button>
          </li>;
        })}
      </ol>
    </>}
    {error&&!order&&<Button onClick={()=>void api('important-order').then(result=>{setOrder(result);setError('');}).catch(e=>setError(e.message))}>Повторить</Button>}
  </section>;
}
