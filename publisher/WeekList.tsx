import {useMemo,useState} from 'react';
import {Accordion,Button,Flex,Icon,Text} from '@gravity-ui/uikit';
import {StarFill} from '@gravity-ui/icons';

type Entry={key:string;title:string;local:Record<string,string>;records:{date:string;time:string}[]};
const calendar=new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',day:'numeric',month:'long'});
const dayMs=86400000;
export function weekOf(date:string){
  const [d,m,y]=date.split('.').map(Number);
  const day=Date.UTC(y,m-1,d), parsed=new Date(day);
  return parsed.getUTCDate()===d&&parsed.getUTCMonth()===m-1
    ?day-((parsed.getUTCDay()+6)%7)*dayMs:Infinity;
}
export function weekLabel(monday:number){
  if(!Number.isFinite(monday))return 'Без даты';
  const start=new Date(monday),end=new Date(monday+6*dayMs);
  if(start.getUTCFullYear()!==end.getUTCFullYear())return calendar.format(start)+' – '+calendar.format(end);
  return calendar.formatRange(start,end);
}
function weeks<T extends Entry>(events:T[]){
  const buckets=new Map<number,Map<string,{item:T;start:number}>>();
  for(const item of events){
    for(const {date,time} of item.records){
      const [d,m,y]=date.split('.').map(Number);
      const day=Date.UTC(y,m-1,d);
      const monday=weekOf(date);
      const start=Number.isFinite(monday)?day+Number(time.slice(0,time.indexOf(':'))||0)*3600000+Number(time.split(':')[1]||0)*60000:Infinity;
      let bucket=buckets.get(monday);
      if(!bucket){bucket=new Map();buckets.set(monday,bucket);}
      const old=bucket.get(item.key);
      if(!old||start<old.start)bucket.set(item.key,{item,start});
    }
  }
  return [...buckets].sort(([a],[b])=>a-b).map(([monday,bucket])=>({
    id:String(monday),label:weekLabel(monday),
    items:[...bucket.values()].sort((a,b)=>a.start-b.start||a.item.title.localeCompare(b.item.title,'ru')).map(x=>x.item)
  }));
}
export function WeekList<T extends Entry>({events,selected,preferredWeek,disabled,onSelect}:{events:T[];selected?:string;preferredWeek?:string;disabled:boolean;onSelect:(item:T,week:string)=>void}){
  const groups=useMemo(()=>weeks(events),[events]);
  const matches=groups.filter(w=>w.items.some(item=>item.key===selected));
  const initial=matches.find(w=>w.id===preferredWeek)??matches[0]??groups[0];
  const [manual,setOpen]=useState<{event?:string;week?:string;open:string|null}>();
  const open=manual&&manual.event===selected&&manual.week===initial?.id?manual.open:initial?.id??null;
  return <Accordion className="event-weeks" size="l" view="top-bottom" value={open}
    onUpdate={open=>setOpen({event:selected,week:initial?.id,open})} ariaLabel="Недели расписания">
    {groups.map(week=><Accordion.Item key={week.id} value={week.id} summary={
      <Flex className="week-heading" alignItems="center">
        <Text variant="subheader-2">{week.label}</Text>
      </Flex>
    }>
      <Flex className="week-events" direction="column">
        {week.items.map(item=><Button key={item.key} className="event-list-item" size="l" width="max" view="flat"
          selected={item.key===selected&&week.id===initial?.id} aria-pressed={item.key===selected&&week.id===initial?.id}
          disabled={disabled} onClick={()=>onSelect(item,week.id)}>
          <Text className="event-list-title" variant="body-2">
            {item.local.important==='1'&&<span className="event-important-star" role="img" aria-label="Важное мероприятие" title="Важное мероприятие"><Icon data={StarFill} size={8}/></span>}
            {item.title}{item.key.startsWith('qtickets:')?' · ID '+item.key.slice(9):''}
          </Text>
        </Button>)}
      </Flex>
    </Accordion.Item>)}
  </Accordion>;
}
