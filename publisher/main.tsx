import {PanelLoading} from './PanelLoading';
import {CalendarImport} from './CalendarImport';
import {ImportantOrder} from './ImportantOrder';
import {SessionParticipants} from './SessionParticipants';
import {WeekList,weekOf} from './WeekList';
import {WeekDownload} from './WeekDownload';
import adminLogo from './admin-logo.svg';
import {CountBadge} from './CountBadge';
import {SessionStartEditor} from './SessionStartEditor';
import {settings} from '@gravity-ui/date-utils';
import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Alert,Button,Card,Checkbox,Dialog,Icon,Label,Provider,Spin,Tab,TabList,TabPanel,TabProvider,Text,Tooltip} from '@gravity-ui/uikit';
import {ArrowUpRight,ArrowRotateRight,Check,Plus,TrashBin} from '@gravity-ui/icons';
import '@gravity-ui/uikit/styles/fonts.css';
import '@gravity-ui/uikit/styles/styles.css';
import './panel-base.css';
import './style.css';
import {Comedians} from './Libraries';
import {Templates, type Template} from './Templates';
import {Choice} from './Choice';
import {PosterGallery} from './PosterGallery';
import {EventDetails,PosterCaption,type LocalEvent} from './EventDetails';
import {api} from './api';

type Row={bundle?:{id:string;formats:string[];labels?:Record<string,string>};coverId?:string;row:number;showId?:number;date:string;time:string;template?:string;participants?:string[];requiresLineup:boolean};
type Group={canDeleteDraft:boolean;fieldRevisions:Record<string,string>;local:LocalEvent;differences:{field:string;label:string;oldValue:string;newValue:string;token:string;row?:number}[];editRevision:string;coverId?:string;eventId?:number;nearestRow?:number;key:string;title:string;revision:string;records:Row[];kind:string;issues:string[];count:number;pending:boolean;idsPending:boolean;venue:string;scheme:string;prices:number[];description?:string;poster:string;publishedPoster?:string|null;url?:string;existing:{row:number;id:number}[]};
type MissingSession={row:number;title:string;key:string;date:string;time:string};
type Conflict={name:string;id:number;oldId:number};
type Binding=Conflict&{active:boolean;canReplace:boolean;token:string;pairs:{row:number;date:string;time:string;oldShow:string;newShow:string}[];shows:{id:string;start:string}[]};
type Preview={qticketsError?:string;skipped?:string[];conflicts?:Conflict[];source:string;at?:string;groups:Group[];unpublished:MissingSession[]};
type PosterJob={separateKey?:string;id:string;name:string;date:string;time:string;scope:string;created:number;phase:string;completed:number;total:number;error?:string;needsPhoto:boolean};
function jobLabel(job:PosterJob){
  if(job.phase==='uncertain'||job.phase==='failed')return job.error;
  if(job.phase==='render')return (job.needsPhoto?'Фото сохранено · ':'')+'собрано '+job.completed+' из '+job.total+(job.error?' · панель продолжит автоматически':'');
  if(job.phase==='submitted')return 'Запрос отправлен в provod.ai…';
  return 'Подготовка фото…';
}

const sessionDay=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
function SessionStart({date,time}:{date:string;time:string}){
  if(!date)return <strong>Первый сеанс</strong>;
  const iso=date.split('.').reverse().join('-');
  const day=new Date(iso+'T00:00:00Z');
  return <time className="session-start" dateTime={iso+'T'+time.padStart(5,'0')+':00+07:00'}>
    <strong>{Number.isNaN(day.getTime())?date:sessionDay.format(day).replace(/ г\.$/,'')}</strong><span>{time}</span>
  </time>;
}
function UnpublishedDot(){
  const label='Сеанс ещё не опубликован в Qtickets';
  return <Tooltip content={label}><span className="unpublished-dot" tabIndex={0} role="img" aria-label={label}/></Tooltip>;
}
function AddSession({group,catalog,disabled,reload,reportError}:{group:Group;catalog:string[];disabled:boolean;reload:()=>Promise<void>;reportError:(message:string)=>void}){
  const [participants,setParticipants]=useState<string[]|null>(null);
  const [saving,setSaving]=useState(false);
  const addButton=React.useRef<HTMLButtonElement>(null);
  const emptyRow=group.records.find(row=>!row.date&&!row.time);
  function close(){
    setParticipants(null);
    requestAnimationFrame(()=>addButton.current?.focus());
  }
  return <>
    <div className="section-heading">
      <Text as="h3" variant="subheader-3">Ближайшие сеансы <CountBadge count={group.records.filter(row=>row.date&&row.time).length}/></Text>
      <Button ref={addButton} disabled={disabled||saving||participants!==null} onClick={()=>{
        if(emptyRow){
          document.querySelector<HTMLInputElement>('#session-'+emptyRow.row+' .session-date input:not([type=hidden])')?.focus();
        }else setParticipants([]);
      }}>{emptyRow?'Заполнить сеанс':'Добавить сеанс'}</Button>
    </div>
    {participants!==null&&<section className="session" aria-label="Новый сеанс">
        <SessionStartEditor date="" time="" status={<UnpublishedDot/>} revision={group.editRevision} disabled={disabled||saving} onCancel={close} save={async(start)=>{
          setSaving(true);
          try{
            await api('schedule-save',{mode:'add',id:group.records[0].row,revision:group.editRevision,changes:{...start,participants}});
            close();
            try{await reload();}catch{reportError('Сеанс сохранён. Обновите страницу, чтобы увидеть его в расписании.');}
          }finally{setSaving(false);}
        }}>
      <SessionParticipants names={participants} required={group.records[0].requiresLineup} catalog={catalog} disabled={disabled||saving} save={async names=>setParticipants(names)}/>
      </SessionStartEditor>
    </section>}
  </>;
}
function App(){
  const [calendarOpen,setCalendarOpen]=useState(()=>location.hash==='#calendar');
  function closeCalendar(){
    setCalendarOpen(false);
    if(location.hash==='#calendar')history.replaceState(null,'',location.pathname+location.search);
  }
  const [tab,setTab]=useState(()=>location.hash.startsWith('#comedians')?'comedians':'schedule');
  const [comicPage,setComicPage]=useState(()=>location.hash.split('/')[1]||'');
  const dirtyComic=useRef(false);
  function leaveComic(){
    return !dirtyComic.current||window.confirm('Выйти из профиля без сохранения изменений?');
  }
  function chooseTab(next:string){
    if(next==='comedians'){location.hash='comedians';return;}
    if(tab==='comedians'){
      if(!leaveComic())return;
      setComicPage('');
    }
    history.replaceState(null,'',location.pathname+location.search+(next==='schedule'&&scheduleView==='important'?'#important':''));
    setTab(next);
  }
  const [comedians,setComedians]=useState<string[]>([]);
  const [scheduleView,setScheduleView]=useState<string>(()=>location.hash==='#important'?'important':'all');
  const missingOnly=scheduleView==='missing';
  const showSchedule=tab==='schedule'&&scheduleView!=='important';
  const showEvents=showSchedule&&!missingOnly;
  const needTemplates=showEvents||tab==='templates';
  useEffect(()=>{
    if(!showEvents)return;
    let live=true;
    api('comedians').then(names=>{if(live)setComedians(names);}).catch(()=>{if(live)setComedians([]);});
    return ()=>{live=false;};
  },[showEvents]);
  useEffect(()=>{
    function openSection(event:HashChangeEvent){
      if(!leaveComic()){
        history.replaceState(null,'',event.oldURL);
        return;
      }
      if(location.hash.startsWith('#comedians')){
        setTab('comedians');setComicPage(location.hash.split('/')[1]||'');return;
      }
      setComicPage('');setTab('schedule');
      if(location.hash==='#important')setScheduleView('important');
      else setScheduleView('all');
    }
    window.addEventListener('hashchange',openSection);
    return ()=>window.removeEventListener('hashchange',openSection);
  },[]);
  function chooseView(view:string){
    setScheduleView(view);
    history.replaceState(null,'',location.pathname+location.search+(view==='important'?'#important':''));
  }
  const [preferredWeek,setPreferredWeek]=useState<string>();
  const [templates,setTemplates]=useState<Template[]>([]);
  const [templateState,setTemplateState]=useState<'idle'|'loading'|'ready'|'error'>('idle');
  async function refreshTemplates(){
    setTemplateState('loading');
    try{setTemplates(await api('templates'));setTemplateState('ready');}
    catch(e){setTemplateState('error');throw e;}
  }
  useEffect(()=>{
    if(needTemplates&&templateState==='idle')void refreshTemplates().catch(()=>{});
  },[needTemplates,templateState]);
  const templateError=templateState==='error'&&<div className="tools" role="alert">Не удалось загрузить шаблоны.
    <Button onClick={()=>void refreshTemplates().catch(()=>{})}>Повторить</Button></div>;
  const [data,setData]=useState<Preview>(),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
  const [checkingProvod,setCheckingProvod]=useState(false);
  const [provodStatus,setProvodStatus]=useState<{ok:boolean;text:string}>();
  async function checkProvod(){
    setCheckingProvod(true);
    setProvodStatus(undefined);
    try{
      await api('provod-check',{});
      setProvodStatus({ok:true,text:'provod.ai принял ключ панели. Генерацию не запускали.'});
    }catch(e){setProvodStatus({ok:false,text:e instanceof Error?e.message:'Не удалось проверить связь с provod.ai.'});}
    finally{setCheckingProvod(false);}
  }
  const [selected,setSelected]=useState(''),[confirm,setConfirm]=useState<false|{revision:string;row:Row}>(false);
  const [approveRows,setApproveRows]=useState(false);
  const [binding,setBinding]=useState<Binding>();
  const [bindingError,setBindingError]=useState('');
  async function resolveBinding(choice:'replace'|'separate'){
    if(!binding)return;
    setBusy(true);setBindingError('');
    try{
      const {key}=await api('binding-save',{id:binding.id,oldId:binding.oldId,token:binding.token,choice});
      setBinding(undefined);setSelected(key);await reload();
      setMessage(choice==='replace'?'Привязка к Qtickets обновлена.':'Создана отдельная карточка мероприятия.');
    }catch(e){setBindingError(e instanceof Error?e.message:'Обновите сравнение.');}
    finally{setBusy(false);}
  }
  const [batch,setBatch]=useState<Preview>();
  const [removing,setRemoving]=useState<(MissingSession&{revision:string;draft?:boolean;showId?:number})>();
  const [publishing,setPublishing]=useState('');
  const [posterJobs,setPosterJobs]=useState<Record<string,string>>({});
  const [queue,setQueue]=useState<PosterJob[]>([]);
  const lastJobs=useRef<PosterJob[]>([]);
  useEffect(()=>{
    if(!showEvents)return;
    let closed=false,running=false,timer:ReturnType<typeof setTimeout>;
    async function poll(){
      if(document.hidden||closed||running)return;
      running=true;
      try{
        const next:PosterJob[]=await api('poster-jobs');
        if(closed)return;
        const previous=lastJobs.current;
        if(JSON.stringify(previous)!==JSON.stringify(next)){
          setQueue(next);
          lastJobs.current=next;
          if(next.some(j=>j.phase==='done'&&previous.some(old=>old.id===j.id&&old.phase!=='done'))){
            const preview=await api('preview');if(!closed)setData(preview);
          }
        }
      }catch{/* Retry polling when the local server is reachable again. */}
      finally{
        running=false;
        if(!closed&&!document.hidden)timer=setTimeout(poll,4000);
      }
    }
    function resume(){clearTimeout(timer);void poll();}
    document.addEventListener('visibilitychange',resume);
    void poll();
    return ()=>{closed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',resume);};
  },[showEvents]);
  const group=data?.groups.find(g=>g.key===selected)??data?.groups[0];
  const eventWeeks=group?.records.map(r=>weekOf(r.date))??[];
  const activeWeek=eventWeeks.includes(Number(preferredWeek))?Number(preferredWeek):Math.min(...eventWeeks);
  async function reload(){
    const next:Preview=await api('preview');setData(next);setConfirm(false);setApproveRows(false);
  }
  async function task(fn:()=>Promise<void>){
    setBusy(true);setError('');setMessage('');
    try{await fn();}catch(e){setError(e instanceof Error?e.message:'Ошибка соединения');}finally{setBusy(false);}
  }
  const [needsSchedule,setNeedsSchedule]=useState(true);
  useEffect(()=>{
    if(showSchedule&&needsSchedule){setNeedsSchedule(false);void task(reload);}
  },[showSchedule,needsSchedule]);
  const offline=Boolean(data?.qticketsError);
  async function publishAll(plan:Preview){
    setBatch(undefined);
    const failures:string[]=[];
    let published=0;
    for(const key of new Set(plan.unpublished.map(session=>session.key))){
      const event=plan.groups.find(item=>item.key===key);
      const sessions=plan.unpublished.filter(item=>item.key===key);
      const count=new Set(sessions.map(item=>JSON.stringify([item.date,item.time]))).size;
      try{
        if(!event||event.issues.length||event.pending||event.idsPending||event.count!==count)
          throw Error(event?.issues.join(' ')||'Проверьте данные неопубликованных сеансов.');
        setPublishing(event.title);
        await api('publish',{key,revision:event.revision,approveRows:true});
        published+=count;
      }catch(e){failures.push(sessions[0].title+' — '+(e instanceof Error?e.message:'Ошибка соединения'));}
    }
    setPublishing('');
    setMessage('Подтверждено сеансов в Qtickets: '+published+'.');
    try{await reload();}catch{failures.push('Не удалось обновить список. Обновите страницу.');}
    if(failures.length)setError(failures.join(' '));
  }
  function select(g:Group){setSelected(g.key);setApproveRows(false);setConfirm(false);setMessage('');setError('');}
  function syncChange(g:Group,token:string,direction:'toQtickets'|'fromQtickets'='toQtickets'){
    void task(async()=>{
      try{
        const endpoint=direction==='fromQtickets'?'import-event-description':'update-event-field';
        await api(endpoint,{key:g.key,eventId:g.eventId,token,revision:g.editRevision});
      }
      finally{await reload();}
      setMessage(direction==='fromQtickets'?'Описание и дисклеймер загружены из Qtickets.':'Изменение сохранено в Qtickets.');
    });
  }

  const sheetTemplate=group?.records.find(record=>record.template?.trim())?.template?.trim()||'';
  const normalize=(text:string)=>text.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru');
  const template=templates.find(t=>normalize(t.key)===normalize(sheetTemplate))?.key??sheetTemplate;
  const options=templates.map(t=>({value:t.key,content:t.key}));
  if(template&&!options.some(o=>o.value===template))options.unshift({value:template,content:template});

  const nearest=group?.records.find(r=>r.row===group.nearestRow);
  const uniqueCovers=group&&normalize(group.title)==='лучший стендап';
  async function saveEventField(g:Group,field:string,value:string){
    const matchEventId=field==='name'&&!g.local.eventId?g.eventId:undefined;
    const result=await api('schedule-save',{mode:'event',id:g.records[0].row,revision:g.editRevision,fieldRevision:g.fieldRevisions[field],changes:{[field]:value},matchEventId});
    if(field==='name')setSelected(k=>k===g.key||!k?result.key:k);
    await reload();
  }
  const publishRow=uniqueCovers&&group?.eventId?nearest:nearest??group?.records[0];
  const publishButton=group?.eventId?<Button disabled={busy||!publishRow||!template} onClick={()=>void task(async()=>{
    await api('publish-cover',{key:group.key,eventId:group.eventId,row:publishRow?.row,revision:group.revision});
    setMessage('Афиша мероприятия обновлена в Qtickets.');
  })}>Обновить афишу в Qtickets</Button>:null;
  function posterControls(g:Group,r:Row,scope:'session'|'session-qtickets'|'qtickets'){
    const ticketPoster=scope!=='session';
    const solo=['сольный концерт','сольный стендап','съёмка сольника'].includes(normalize(template));
    const sessionKey=JSON.stringify([g.key,r.date,solo?'':r.time]);
    const eventJobs=queue.filter(j=>(j.separateKey||normalize(j.name))===g.key);
    const related=eventJobs.filter(j=>(j.date===r.date&&(solo||j.time===r.time))||(!solo&&scope==='qtickets'&&j.scope===scope));
    const job=related.filter(j=>j.scope===scope).sort((a,b)=>b.created-a.created)[0];
    const preparing=Boolean(posterJobs[sessionKey])||related.some(j=>!['done','uncertain','failed'].includes(j.phase));
    const sessionPhoto=normalize(g.title)==='лучший стендап';
    // Sessions without a lineup can inherit an earlier show's photo.
    const inherited=(sessionPhoto||normalize(template)==='лучший стендап')&&!r.participants?.length;
    const finished=(inherited?eventJobs:related).filter(j=>j.phase==='done'&&j.needsPhoto);
    const photoVersion=finished.length+'-'+Math.max(0,...finished.map(j=>j.created));
    const selectedTemplate=templates.find(t=>t.key===template);
    const slots=selectedTemplate?.portraitSlots;
    const missingSlots=Boolean(slots && r.participants?.length!==slots);
    const usesPhoto=(!sessionPhoto||!ticketPoster)&&selectedTemplate?.photoFormats?.some(f=>sessionPhoto?f!=='site':ticketPoster?f==='qtickets':f!=='site'&&f!=='qtickets');
    const apps=selectedTemplate?.applications?.filter(a=>ticketPoster?a.key==='qtickets':uniqueCovers||a.key!=='qtickets')||[];
    async function refreshPhoto(){
      const uncertain=related.filter(j=>j.phase==='uncertain');
      if(uncertain.length){
        const reason=uncertain.map(j=>j.error).filter(Boolean).join('\n');
        const action=slots===4&&!selectedTemplate?.groupPhoto?'Заново обработать все 4 портрета':'Обновить фото';
        if(!window.confirm((reason||'Предыдущий запрос мог быть оплачен.')+'\n\n'+action+' с возможным повторным списанием?'))return;
      }
      const label=g.title+' · '+r.date+' '+r.time;
      setPosterJobs(prev=>({...prev,[sessionKey]:'Обновляется фото'+' · '+label}));
      try{
        await api('render-posters',{row:r.row,title:g.title,date:r.date,time:r.time,template,scope,refreshPhoto:true,photoOnly:true,background:true,confirmUncertain:uncertain.map(j=>j.id)});
        lastJobs.current=await api('poster-jobs');setQueue(lastJobs.current);
      }catch(e){setError(label+' — '+(e instanceof Error?e.message:'Ошибка соединения'));}
      finally{setPosterJobs(prev=>{const next={...prev};delete next[sessionKey];return next;});}
    }
    return <>
      {scope==='qtickets'&&publishButton&&<div className="tools">{publishButton}</div>}
      {usesPhoto&&missingSlots&&<Text variant="caption-2">Выберите четырёх комиков в составе сеанса, затем обновите фото.</Text>}
      {usesPhoto&&job&&job.phase!=='done'&&job.phase!=='upload'&&<Text role="status" variant="caption-2">{jobLabel(job)}</Text>}
      {apps.length>0&&<div className="poster-actions-row">
        <PosterGallery apps={apps} row={r.row} template={template} title={g.title} version={[g.editRevision,selectedTemplate?.id,photoVersion].join('-')}/>
        {usesPhoto&&<Tooltip content={selectedTemplate?.groupPhoto?"Обновить общее фото четырёх комиков · 1 запрос к provod.ai":slots===4?"Обновить 4 портрета · 4 запроса к provod.ai":"Обновить фото"}><Button className="photo-refresh" aria-label="Обновить фото" loading={preparing} disabled={busy||preparing||missingSlots}
          onClick={()=>void refreshPhoto()}><Icon data={ArrowRotateRight} size={16}/></Button></Tooltip>}
      </div>}
    </>;
  }
  return <main aria-busy={showSchedule&&busy}>
    <header><img className="admin-logo" src={adminLogo} alt="Томедия Admin"/>{location.protocol==='https:'&&<Button href="/account" view="outlined">Команда</Button>}</header>
    <TabProvider value={tab} onUpdate={chooseTab}>
    <TabList aria-label="Разделы панели" size="l" contentOverflow="wrap">
      <Tab value="schedule">Расписание</Tab><Tab value="comedians">Комики</Tab><Tab value="templates">Шаблоны афиш</Tab>
    </TabList>
    <TabPanel value="schedule"><div className="schedule-panel">
    <div className="schedule-intro">
    <Text as="h1" variant="header-2">Публикация мероприятий</Text>
    <div className="source">
      <Button onClick={()=>setCalendarOpen(true)}>Импорт из Google Календаря</Button>
      {calendarOpen&&<CalendarImport close={closeCalendar} saved={message=>{
        closeCalendar();setMessage(message);void reload().catch(e=>setError(e.message));
      }}/>}
      <Button view="outlined" size="s" disabled={busy} loading={checkingProvod} onClick={()=>void checkProvod()}
        title="Проверить подключение и ключ без генерации фото">Проверить provod.ai</Button>
      <Button view="flat" size="s" href="https://app.provod.ai/balance" target="_blank" rel="noopener noreferrer" title="Открыть баланс API в кабинете provod.ai">
        Баланс provod.ai <Icon data={ArrowUpRight} size={14}/>
      </Button>
    </div>
    </div>
    {provodStatus&&<div role={provodStatus.ok?'status':'alert'}><Alert theme={provodStatus.ok?'success':'danger'} message={provodStatus.text} onClose={()=>setProvodStatus(undefined)}/></div>}
    {showEvents&&templateError}
    {showSchedule&&error&&<div role="alert" className="tools"><Alert theme="danger" message={error}/>
      {!data&&<Button onClick={()=>void task(reload)}>Повторить</Button>}</div>}{message&&<div role="status"><Alert theme="success" message={message}/></div>}
    {Object.entries(posterJobs).map(([key,label])=><div key={key} role="status" className="tools"><Spin className="photo-update-spin" size="xs"/>{label}</div>)}
    {showSchedule&&offline&&<Alert theme="warning" message="Расписание доступно для редактирования. Для сверки публикаций восстановите связь с Qtickets и обновите страницу."/>}
    {showSchedule&&!!data?.skipped?.length&&<Alert theme="warning" message={'Неоднозначная привязка к Qtickets. Проверьте мероприятия: '+data.skipped.join(', ')}/>}
    {showSchedule&&data?.conflicts?.map(c=><Button key={c.id} disabled={busy} onClick={()=>void task(async()=>{
      setBindingError('');setBinding(await api('binding-review',{id:c.id,oldId:c.oldId}));
    })}>Разобрать конфликт · {c.name}</Button>)}
    {binding&&<Dialog open aria-labelledby="binding-title" onOpenChange={open=>{if(!open&&!busy)setBinding(undefined);}}>
      <Dialog.Header id="binding-title" caption={binding.name}/>
      <Dialog.Body><div className="confirm">
        <strong>Сейчас в панели · ID {binding.oldId}</strong>
        <Text>Мероприятие {binding.active?'активно':'отключено'} в Qtickets</Text>
        {binding.pairs.map(p=><Text key={p.row}>{p.date} {p.time} · сеанс {p.oldShow||'без ID'}</Text>)}
        <strong>Действующее мероприятие в Qtickets · ID {binding.id}</strong>
        {binding.shows.map(s=><Text key={s.id}>{new Date(s.start).toLocaleString('ru-RU',{timeZone:'Asia/Tomsk',dateStyle:'short',timeStyle:'short'})} · сеанс {s.id}</Text>)}
        <Text>{binding.canReplace?(binding.active?'Если это одно мероприятие, обновите привязку.':'Прежнее мероприятие отключено, время сеансов совпадает. Рекомендуем обновить привязку.'):'Сеансы не удалось однозначно сопоставить. Можно сохранить отдельную карточку.'}</Text>
        <Text>При перепривязке сохранятся афиша, состав и локальные правки. Изменятся ID и ссылка на билеты в панели.</Text>
        {bindingError&&<Alert theme="danger" message={bindingError}/>}
        <Button view="action" disabled={busy||!binding.canReplace} onClick={()=>void resolveBinding('replace')}>Обновить привязку</Button>
        <Button disabled={busy} onClick={()=>void resolveBinding('separate')}>Оставить оба мероприятия</Button>
        <Button view="flat" disabled={busy} onClick={()=>setBinding(undefined)}>Отмена</Button>
      </div></Dialog.Body>
    </Dialog>}
    <TabProvider value={scheduleView} onUpdate={chooseView}>
    <TabList aria-label="Вид расписания" size="m" contentOverflow="wrap">
      <Tab value="all">Все<span className="tab-qualifier"> мероприятия</span></Tab>
      <Tab value="missing" disabled={offline} counter={data&&!offline?data.unpublished.length:undefined}>Нет в Qtickets</Tab>
      <Tab value="important">Важные<span className="tab-qualifier"> мероприятия</span></Tab>
    </TabList>
    {showSchedule&&!data&&(busy||needsSchedule)&&<PanelLoading label="Загрузка расписания"/>}
    <TabPanel value="important">
      {tab==='schedule'&&scheduleView==='important'&&<ImportantOrder onRemoved={()=>setNeedsSchedule(true)}/>}
    </TabPanel>
    <TabPanel value="missing">
    {data&&missingOnly&&<section className="missing-sessions" aria-label="Сеансы, которых нет в Qtickets">
      <div className="section-heading"><Text as="h2" variant="header-2">К публикации</Text><Button view="action" disabled={busy||offline||!data.unpublished.length} onClick={()=>{
        setBatch(data);setApproveRows(false);
      }}>Опубликовать все</Button>
      {publishing&&<span role="status">Публикуется мероприятие «{publishing}»…</span>}</div>
      {batch&&<Dialog open onOpenChange={open=>{if(!open)setBatch(undefined);}} aria-labelledby="publish-all-title">
        <Dialog.Header id="publish-all-title" caption="Опубликовать все сеансы?"/>
        <Dialog.Body><div className="confirm">
          <Text>Сеансы к публикации в Qtickets</Text>
          <ul>{batch.unpublished.map(r=><li key={r.row}>{r.date} · {r.time} · {r.title}</li>)}</ul>
          <Checkbox checked={approveRows} onUpdate={setApproveRows}>Одобряю публикацию перечисленных сеансов</Checkbox>
        </div></Dialog.Body>
        <Dialog.Footer textButtonApply="Опубликовать все" textButtonCancel="Отмена"
          propsButtonApply={{disabled:busy||!approveRows}}
          onClickButtonCancel={()=>setBatch(undefined)} onClickButtonApply={()=>void task(()=>publishAll(batch))}/>
      </Dialog>}
      {!offline&&data.unpublished.length===0&&<p>Все будущие сеансы из расписания есть в Qtickets.</p>}
      {data.unpublished.map(r=><div key={r.row} className="missing-item"><button type="button" className="missing-row" onClick={()=>{
          const g=data.groups.find(g=>g.key===r.key);
          if(g){select(g);setPreferredWeek(String(weekOf(r.date)));setScheduleView('all');requestAnimationFrame(()=>{
            const target=document.getElementById('session-'+r.row);
            target?.focus({preventScroll:true});target?.scrollIntoView({block:'center'});
          });}
        }}>
        <Text variant="subheader-2">{r.title}</Text>
        <SessionStart date={r.date} time={r.time}/>
      </button>
        <Button view="flat-secondary" disabled={busy||offline} title="Удалить сеанс" aria-label={'Удалить сеанс '+r.title+' '+r.date+' '+r.time}
          onClick={()=>{const g=data.groups.find(g=>g.key===r.key);if(g)setRemoving({...r,revision:g.editRevision});}}><Icon data={TrashBin}/></Button>
      </div>)}
    </section>}
    </TabPanel>
      {removing&&<Dialog open onOpenChange={open=>{if(!open&&!busy)setRemoving(undefined);}} aria-labelledby="remove-session-title">
        <Dialog.Header id="remove-session-title" caption={removing.draft?'Удалить черновик мероприятия?':'Удалить сеанс из расписания?'}/>
        <Dialog.Body><div className="confirm"><Text>{[removing.title,removing.date,removing.time].filter(Boolean).join(' · ')}</Text>
          {removing.showId&&<Text>Сеанс будет отключён в Qtickets и удалён из расписания панели.</Text>}
        </div></Dialog.Body>
        <Dialog.Footer textButtonApply={removing.draft?'Удалить черновик':'Удалить сеанс'} textButtonCancel="Отмена" loading={busy} propsButtonApply={{view:'outlined-danger',disabled:busy}}
          propsButtonCancel={{disabled:busy}} onClickButtonCancel={()=>setRemoving(undefined)} onClickButtonApply={()=>void task(async()=>{
            const target=removing;setRemoving(undefined);
            await api(target.draft?'delete-draft':'delete-session',{id:target.row,key:target.key,revision:target.revision,showId:target.showId});
            if(target.draft){setSelected('');setPreferredWeek(undefined);}
            await reload();setMessage(target.draft?'Черновик удалён.':target.showId?'Сеанс отключён в Qtickets и удалён из расписания.':'Сеанс удалён из расписания.');
          })}/>
      </Dialog>}
    <TabPanel value="all">
    {data&&scheduleView==='all'&&<div className="workspace"><Card className="event-picker" type="container" view="outlined" role="region" aria-label="Мероприятия">
      <Button view="action" size="l" width="max" disabled={busy} onClick={()=>void task(async()=>{
        const result=await api('schedule-save',{mode:'draft'});setSelected(result.key);await reload();
      })}><Icon data={Plus} size={16}/>Добавить мероприятие</Button>
      {!data.groups.length&&<p>В расписании пока нет мероприятий.</p>}
      <WeekList events={data.groups} selected={group?.key} preferredWeek={preferredWeek} disabled={busy} onSelect={(g,week)=>{
        select(g);setPreferredWeek(week);
        if(matchMedia('(max-width:45rem)').matches)requestAnimationFrame(()=>document.querySelector('.event-column')?.scrollIntoView({block:'start'}));
      }}/></Card>
      {group&&<div className="event-column">
        <Button className="return-to-events" view="flat" onClick={()=>document.querySelector('.event-picker')?.scrollIntoView({block:'start'})}>К списку мероприятий</Button>
        <WeekDownload key={activeWeek} week={activeWeek}/><article><div className="event-overview">
        <div className="event-summary">
          <EventDetails statusTheme={offline?'normal':group.kind==='duplicate'?'success':'normal'} status={offline?'Статус Qtickets неизвестен':group.kind==='new'?'Новое мероприятие':group.kind==='duplicate'?'Уже в Qtickets':'Существующее мероприятие'} key={group.records[0].row} local={group.local} differences={group.differences.filter(d=>!d.row)} disabled={busy}
            save={(field,value)=>saveEventField(group,field,value)}
            sync={token=>syncChange(group,token)} importDescription={token=>syncChange(group,token,'fromQtickets')}/>
          {group.canDeleteDraft&&<div><Button view="flat-danger" disabled={busy} onClick={()=>setRemoving({draft:true,row:group.records[0].row,key:group.key,title:group.title,date:'',time:'',revision:group.editRevision})}><Icon data={TrashBin}/>Удалить черновик</Button></div>}

        </div>
        <section className="qtickets-poster" aria-labelledby="event-poster-heading">
          <Text as="h3" variant="subheader-3" id="event-poster-heading">Афиша мероприятия</Text>
          <Choice label="Шаблон афиши" value={template} options={options} disabled={busy} onChange={next=>void task(async()=>{
            await api('schedule-save',{mode:'template',id:group.records[0].row,revision:group.editRevision,changes:{template:next}});
            await reload();
          })}/>
          <PosterCaption key={group.records[0].row} value={group.local.caption||''} disabled={busy} save={value=>saveEventField(group,'caption',value)}/>
          {uniqueCovers&&group.eventId&&<Text variant="body-2">{nearest
              ? 'Ближайший сеанс · '+nearest.date+' · '+nearest.time
              : 'Ближайший сеанс Qtickets отсутствует в расписании'}</Text>}
          {publishRow?posterControls(group,publishRow,'qtickets'):publishButton}
        </section></div>
        {group.idsPending&&<div className="notice"><p>Сеансы подтверждены в Qtickets. Осталось записать ID в расписание.</p><Button disabled={busy} onClick={()=>void task(async()=>{await api('sync-ids',{key:group.key});await reload();setMessage('ID записаны в расписание.');})}>Повторить запись ID</Button></div>}
        {group.pending&&<div className="notice"><p>Результат отправки пока не подтверждён.</p><Button disabled={busy} onClick={()=>void task(async()=>{await api('reconcile',{key:group.key});await reload();setMessage('Сверка с Qtickets завершена. Данные обновлены.');})}>Сверить с Qtickets</Button></div>}
        <div className="dates">
          <AddSession key={group.records[0].row} group={group} catalog={comedians} disabled={busy} reload={reload} reportError={setError}/>
          {[...group.records].sort((a,b)=>(a.date.split('.').reverse().join('')+a.time.padStart(5,'0')).localeCompare(b.date.split('.').reverse().join('')+b.time.padStart(5,'0'))).map(r=>{
          const published = group.existing.find(show=>show.row===r.row);
          const move=group.differences.find(d=>d.row===r.row);
          return <section key={r.row} id={'session-'+r.row} tabIndex={-1} className={published ? 'session session--published' : 'session'}>
            <SessionStartEditor date={r.date} time={r.time} revision={group.editRevision} disabled={busy} save={async(changes,revision)=>{
              await api('schedule-save',{mode:'session',id:r.row,revision,changes,matchEventId:published&&!r.showId?group.eventId:undefined});
              await reload();
            }} status={<>
              {r.date&&r.time&&<Tooltip content="Удалить сеанс">
                <Button view="flat" size="s" className="delete-session-icon" aria-label="Удалить сеанс"
                  disabled={busy||offline||group.pending||group.idsPending}
                  onClick={()=>setRemoving({row:r.row,key:group.key,title:group.title,date:r.date,time:r.time,revision:group.editRevision,showId:published?.id??r.showId})}>
                  <Icon data={TrashBin} size={16}/>
                </Button>
              </Tooltip>}
              {published&&!offline?<Tooltip content="Уже в Qtickets">
              <span className="published-check" tabIndex={0} role="img" aria-label="Уже в Qtickets"><Icon data={Check} size={18}/></span>
              </Tooltip>:offline||r.showId?<Label theme="normal">Статус Qtickets неизвестен</Label>:<UnpublishedDot/>}
            </>}>
          {move&&<div className="tools">
            <Text variant="body-2">В Qtickets {move.oldValue} → {move.newValue}</Text>
            <Button disabled={busy||offline||group.pending||group.idsPending} onClick={()=>syncChange(group,move.token)}>Обновить сеанс в Qtickets</Button>
          </div>}

          <SessionParticipants names={r.participants||[]} required={r.requiresLineup} catalog={comedians} disabled={busy} save={async participants=>{
            await api('schedule-save',{mode:'session',id:r.row,revision:group.editRevision,changes:{participants}});
            await reload();
          }}/>
          {posterControls(group,r,'session')}
          {data.unpublished.some(s=>s.row===r.row)&&<Button disabled={busy||group.pending||group.idsPending} onClick={()=>{
            setApproveRows(false);setConfirm({revision:group.revision,row:r});
          }}>Опубликовать сеанс</Button>}
          </SessionStartEditor>
        </section>})}</div>
        {confirm&&<Dialog open onOpenChange={open=>{if(!open&&!busy)setConfirm(false);}} aria-labelledby="publish-title">
          <Dialog.Header id="publish-title" caption={group.title}/>
          <Dialog.Body><div className="confirm">
          <SessionStart date={confirm.row.date} time={confirm.row.time}/>
          <Checkbox checked={approveRows} onUpdate={setApproveRows}>Одобряю публикацию этого сеанса</Checkbox></div></Dialog.Body>
          <Dialog.Footer
            textButtonApply="Опубликовать сеанс"
            textButtonCancel="Отмена"
            loading={busy}
            propsButtonApply={{disabled:offline||confirm.revision!==group.revision||!approveRows||busy}}
            propsButtonCancel={{disabled:busy}}
            onClickButtonCancel={()=>setConfirm(false)}
            onClickButtonApply={()=>void task(async()=>{
            try{await api('publish-session',{key:group.key,revision:confirm.revision,row:confirm.row.row,approveRows});setMessage('Сеанс опубликован в Qtickets.');}
            catch(error){await reload().catch(()=>{});throw error;}
            await reload();
          })}/></Dialog>}
      </article></div>}</div>}
    </TabPanel>
    </TabProvider>
    </div>
    </TabPanel>
    <TabPanel value="comedians">{tab==='comedians'&&<Comedians dirty={dirtyComic} page={comicPage} onRename={()=>setNeedsSchedule(true)} onCreate={id=>{
      history.replaceState(null,'','#comedians/'+id);setComicPage(id);
    }}/>}</TabPanel>
    <TabPanel value="templates">{templateError}
    {tab==='templates'&&(templateState==='loading'||templateState==='idle')&&!templates.length&&<PanelLoading label="Загрузка шаблонов"/>}
    {tab==='templates'&&(templateState==='ready'||templates.length>0)&&<Templates entries={templates} refresh={refreshTemplates} onChange={(oldName,newName)=>{
      if(newName)setData(prev=>prev&&({...prev,groups:prev.groups.map(g=>({...g,records:g.records.map(r=>normalize(r.template||'')===normalize(oldName)?{...r,template:newName}:r)}))}));
    }}/>}</TabPanel>
    </TabProvider>
  </main>;
}
void settings.loadLocale('ru').then(()=>createRoot(document.getElementById('root')!).render(<Provider theme="system" lang="ru"><App/></Provider>));


