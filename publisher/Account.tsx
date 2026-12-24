import React,{useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Alert,Button,ClipboardButton,Dialog,Label,PasswordInput,Provider,Spin,Text,TextInput} from '@gravity-ui/uikit';
import '@gravity-ui/uikit/styles/fonts.css';
import '@gravity-ui/uikit/styles/styles.css';
import './panel-base.css';
import './account.css';
import logo from './admin-logo.svg';

type Member={name:string;active:number};
type Setup={seed:string;qr:string;name:string};
type Reader={id:string;expiresAt:number;fingerprint?:string;renewable:boolean};
type Screen={screen:'login'|'setup'|'team'|'reader';name?:string;members?:Member[];inviteUntil?:number;
  canManageReader?:boolean;reader?:Reader|null;readerRevision?:string;freshUntil?:number};
const initial:Screen=JSON.parse(document.getElementById('account-data')!.textContent!);
const invitation=location.hash.slice(1);
const readerLink=/^[0-9a-f]{64}$/.test(invitation)?invitation:'';
const readerLogin=initial.screen==='login'&&location.origin==='https://panel.stage.tomediya.ru'&&
  new URLSearchParams(location.search).get('next')==='vk-reader';
const readerPage='/account/vk-reader';
if(invitation)history.replaceState(null,'',location.pathname);

async function post(action:string,data:Record<string,string>={}){
  const response=await fetch('/account/'+action,{method:'POST',body:new URLSearchParams(data)});
  const result=await response.json().catch(()=>null);
  if(!result)throw Error('Панель временно недоступна. Повторите попытку позже.');
  if((action==='invite'||action==='vk-reader')&&response.status===428)return {needsCode:true};
  if(!response.ok){
    if(response.status===401&&initial.screen==='reader')location.replace('/account/login?next=vk-reader'+(readerLink?'#'+readerLink:''));
    if(response.status===401&&initial.screen==='team')location.replace('/account/login');
    throw Error(result.error||'Не удалось выполнить запрос.');
  }
  return result;
}
function values(form:HTMLFormElement){return Object.fromEntries(new FormData(form)) as Record<string,string>;}
function useAction(){
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  async function run(action:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError('');
    try{await action();}catch(e){setError(e instanceof Error?e.message:'Проверьте соединение и попробуйте ещё раз.');}finally{setBusy(false);}
  }
  return {busy,error,run,clear:()=>setError('')};
}
function Message({error}:{error:string}){
  return error?<div role="alert"><Alert theme="danger" message={error}/></div>:null;
}
function LoginField({invite=false}:{invite?:boolean}){
  return <div className="account-field"><label htmlFor="login">{invite?'Логин сотрудника':'Логин'}</label>
    <TextInput id="login" name="name" size="l" autoComplete={invite?'off':'username'} controlProps={{required:true,maxLength:80,autoCapitalize:'none',spellCheck:false}}/></div>;
}
function Credentials({fresh=false,login=''}:{fresh?:boolean;login?:string}){
  const [hint,setHint]=useState('');
  const worker=useRef<Worker|null>(null),revision=useRef(0);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useEffect(()=>()=>{clearTimeout(timer.current);worker.current?.terminate();},[]);
  function evaluate(password:string){
    const id=++revision.current;
    clearTimeout(timer.current);
    if(password.length<12){setHint('');return;}
    setHint('Оцениваем пароль…');
    timer.current=setTimeout(()=>{
      if(!worker.current){
        worker.current=new Worker('/account/password-strength.js');
        worker.current.onmessage=({data})=>{
          if(data.id!==revision.current)return;
          const levels=['Очень слабый','Слабый','Средний','Сильный','Очень сильный'];
          setHint('Стойкость: '+levels[data.score]+'. '+data.hint);
        };
        worker.current.onerror=()=>{setHint('Оценка временно недоступна.');worker.current?.terminate();worker.current=null;};
      }
      worker.current.postMessage({id,password,login});
    },180);
  }
  return <>
    <div className="account-field"><label htmlFor="password">Пароль</label>
      <PasswordInput id="password" name="password" size="l" hideCopyButton autoComplete={fresh?'new-password':'current-password'}
        onUpdate={fresh?evaluate:undefined} controlProps={{required:true,minLength:fresh?12:undefined,maxLength:256,'aria-describedby':fresh?'password-strength':undefined}}/>
      {fresh&&<span id="password-strength" aria-live="polite"><Text color="secondary">{hint||'Минимум 12 символов'}</Text></span>}</div>
    <CodeField/> 
  </>;
}
function CodeField({confirm=false,id='code'}:{confirm?:boolean;id?:string}){
  return <div className="account-field"><label htmlFor={id}>{confirm?'Ваш код из аутентификатора':'Код из аутентификатора'}</label>
      <TextInput id={id} name="code" size="l" placeholder="6 цифр" autoComplete="one-time-code"
        controlProps={{required:true,pattern:'[0-9]{6}',maxLength:6,inputMode:'numeric'}}/></div>;
}
function Login({setup}:{setup:boolean}){
  const [details,setDetails]=useState<Setup>(),[loadError,setLoadError]=useState(''),[manual,setManual]=useState(false);
  const action=useAction();
  useEffect(()=>{
    if(!setup)return;
    if(!invitation){setLoadError('Откройте полную ссылку, которую вам прислали.');return;}
    post('setup',{invite:invitation}).then(setDetails).catch(e=>setLoadError(e.message));
  },[setup]);
  return <section className={'access-card auth-form'+(details?' enrollment':'')}>
    <Text as="h1" variant="header-2">{setup?'Настройка входа':'Вход в панель'}</Text>
    {readerLogin&&<Text color="secondary">Войдите, чтобы настроить доступ к VK Рекламе.</Text>}
    {loadError?<><Message error={loadError}/><Button href="/account/login">Ко входу</Button></>:setup&&!details?<Spin/>:
      <div className="auth-columns">
        {details&&<div className="auth-factor"><Text as="h2" variant="subheader-2">Добавьте аккаунт {details.name}</Text>
          <Text color="secondary">Отсканируйте QR-код в приложении-аутентификаторе.</Text>
          <img className="account-qr" src={details.qr} alt="QR-код для аутентификатора"/>
          <Button view="flat" onClick={()=>setManual(!manual)}>{manual?'Скрыть ключ':'Ввести ключ вручную'}</Button>
          {manual&&<><code>{details.seed}</code><Text color="secondary">TOTP · 6 цифр · 30 секунд</Text></>}</div>}
        <form className="auth-fields" onSubmit={e=>{e.preventDefault();const data=values(e.currentTarget);
          void action.run(async()=>{
            await post(setup?'enroll':'login',details?{...data,invite:invitation,seed:details.seed}:data);
            location.replace(readerLogin?readerPage+(readerLink?'#'+readerLink:''):'/');
          });}}>
          {setup?<Text as="h2" variant="subheader-2">Задайте пароль и подтвердите вход</Text>:<LoginField/>}
          <Credentials fresh={setup} login={details?.name}/><Message error={action.error}/>
          <Button type="submit" view="action" size="l" loading={action.busy}>{setup?'Активировать аккаунт':'Войти'}</Button>
        </form></div>}
  </section>;
}
const vkAccessNotice='Codex получает доступ к API кабинета VK Рекламы. Менять бюджет, запускать, останавливать и удалять рекламу можно только по указанию владельца. После запуска возможны списания уже с первых показов.';
function ReaderAccess(){
  const embedded=initial.screen==='team';
  const [reader,setReader]=useState(initial.reader);
  const [requested,setRequested]=useState(embedded?'':readerLink);
  const [dialog,setDialog]=useState<'renew'|'revoke'|null>(null);
  const [needsCode,setNeedsCode]=useState(Date.now()>=(initial.freshUntil??0));
  const [notice,setNotice]=useState('');
  const action=useAction();
  const fingerprint=requested.slice(0,12);
  const replacing=Boolean(requested&&reader&&reader.fingerprint!==fingerprint);
  const granting=Boolean(requested&&(!reader||replacing));
  const revoking=dialog==='revoke';
  function open(mode:'renew'|'revoke'){
    action.clear();setNotice('');
    setNeedsCode(Date.now()>=(initial.freshUntil??0));
    setDialog(mode);
  }
  function close(){if(!action.busy){setDialog(null);action.clear();}}
  const change=(operation:'grant'|'renew'|'revoke',fields:Record<string,string>={})=>action.run(async()=>{
    const data=await post('vk-reader',{action:operation,revision:reader?.id??initial.readerRevision??'',...fields});
    if(data.needsCode){setNeedsCode(true);return;}
    setReader(data.reader);setRequested('');setDialog(null);
    setNotice(operation==='grant'?'Доступ открыт.':operation==='renew'?'Доступ продлён.':'Доступ отозван.');
  });
  const title=<div className="vk-heading">
    <Text as={embedded?'h2':'h1'} variant={embedded?'subheader-2':'header-2'} id="vk-title">VK Реклама</Text>
    <Label theme={reader?'success':'normal'}>{reader?'Подключено':'Не подключено'}</Label>
  </div>;
  return <section className={'access-card vk-card '+(embedded?'vk-inline':'auth-form')} aria-labelledby="vk-title">
    <div className="vk-row">
      <div className="vk-summary">
        {title}
        <Text>Управление рекламой через Codex</Text>
        {reader&&<Text color="secondary">Доступ до <time dateTime={new Date(reader.expiresAt).toISOString()}>
          {new Date(reader.expiresAt).toLocaleString('ru-RU',{dateStyle:'long',timeStyle:'short',timeZone:'Asia/Tomsk'})}
        </time> по Томску</Text>}
      </div>
      {reader&&!granting&&<div className="vk-actions">
        {reader.renewable&&<Button view="outlined" size="l" onClick={()=>open('renew')}>Продлить доступ</Button>}
        <Button view="flat-danger" size="l" onClick={()=>open('revoke')}>Отозвать доступ</Button>
      </div>}
    </div>
    {(reader||granting)&&<Text>{vkAccessNotice}</Text>}
    {!embedded&&invitation&&!readerLink?<Alert theme="danger" message="Ссылка неполная. Откройте её заново из рекламного чата."/>:
      !reader&&!granting&&<Text color="secondary">Для подключения откройте ссылку из рекламного чата.</Text>}
    {granting&&<form className="auth-fields" onSubmit={e=>{
      e.preventDefault();void change('grant',{...values(e.currentTarget),hash:requested});
    }}>
      <Text>Сверьте отпечаток с сообщением в рекламном чате.</Text>
      <Text as="code" variant="subheader-2">{fingerprint}</Text>
      {replacing&&<Alert theme="warning" message="Предыдущий доступ закроется сразу после замены."/>}
      {needsCode&&<CodeField confirm id="vk-grant-code"/>}
      <Button type="submit" view="action" size="l" loading={action.busy}>{replacing?'Заменить доступ':'Подключить на 90 дней'}</Button>
    </form>}
    {notice&&<Text role="status" color="secondary">{notice}</Text>}
    {!dialog&&<Message error={action.error}/>}
    {!embedded&&<Button view="flat-secondary" href="/account">К настройкам команды</Button>}
    <Dialog className="vk-dialog" maxWidth="s" open={dialog!==null} onOpenChange={visible=>{if(!visible)close();}} aria-labelledby="vk-dialog">
      <Dialog.Header id="vk-dialog" caption={revoking?'Отозвать доступ к VK Рекламе?':'Продлить доступ к VK Рекламе?'}/>
      <Dialog.Body>
        {revoking?<Text>Codex потеряет доступ к отчётам и управлению. Уже запущенная реклама продолжит работать.</Text>:
          <form id="vk-renew" className="auth-fields" onSubmit={e=>{e.preventDefault();void change('renew',values(e.currentTarget));}}>
            <Text>{vkAccessNotice}</Text>
            <Text>Новый срок составит 90 дней с момента подтверждения.</Text>
            {needsCode&&<CodeField confirm id="vk-renew-code"/>}
          </form>}
        <Message error={action.error}/>
      </Dialog.Body>
      <Dialog.Footer textButtonCancel="Отмена" onClickButtonCancel={close}
        textButtonApply={revoking?'Отозвать':'Продлить на 90 дней'} loading={action.busy}
        propsButtonApply={revoking?{view:'outlined-danger'}:{type:'submit',form:'vk-renew'}}
        onClickButtonApply={revoking?()=>void change('revoke'):undefined}/>
    </Dialog>
  </section>;
}
function Team(){
  const [members,setMembers]=useState(initial.members||[]),[dialog,setDialog]=useState<'invite'|'disable'|null>(null);
  const [target,setTarget]=useState(''),[link,setLink]=useState('');
  const [inviteUntil,setInviteUntil]=useState(initial.inviteUntil??0);
  const [needsCode,setNeedsCode]=useState(false);
  useEffect(()=>{
    if(dialog!=='invite')return;
    const remaining=inviteUntil-Date.now();
    if(remaining<=0){setNeedsCode(true);return;}
    setNeedsCode(false);
    const timer=setTimeout(()=>setNeedsCode(true),remaining);
    return ()=>clearTimeout(timer);
  },[inviteUntil,dialog]);
  const action=useAction();
  function close(){if(!action.busy){setDialog(null);setLink('');action.clear();}}
  return <section className="team">
    <div className="team-heading"><div><Text as="h1" variant="header-2">Команда</Text><Text color="secondary">Доступ к расписанию, афишам и публикации в Qtickets</Text></div>
      <Button view="action" size="l" onClick={()=>{action.clear();setDialog('invite');}}>Пригласить сотрудника</Button></div>
    <div className="access-card member-list"><Text as="h2" variant="subheader-2">Сотрудники</Text>
      {members.map(m=><div key={m.name} className="member-row">
        <div className="member-name"><Text variant="body-2">{m.name}</Text>{m.name===initial.name&&<Text color="secondary">Вы</Text>}</div>
        <Label theme={m.active?'success':'normal'}>{m.active?'Есть доступ':'Доступ отключён'}</Label>
        <div className="member-action">{m.name!==initial.name&&Boolean(m.active)&&<Button view="flat-danger" onClick={()=>{action.clear();setTarget(m.name);setDialog('disable');}}>Отключить</Button>}</div>
      </div>)}
    </div>
    {!dialog&&<Message error={action.error}/>}
    {initial.canManageReader&&(initial.reader===undefined?
      <div className="logout"><Button href={readerPage} view="outlined">Проверить доступ к VK Рекламе</Button></div>:<ReaderAccess/>)}
    <Button className="logout" view="flat-secondary" loading={action.busy&&!dialog} onClick={()=>void action.run(async()=>{await post('logout');location.replace('/account/login');})}>Выйти из аккаунта</Button>
    <Dialog open={dialog!==null} onOpenChange={open=>{if(!open)close();}} aria-labelledby="team-dialog">
      <Dialog.Header id="team-dialog" caption={dialog==='disable'?'Отключить доступ?':link?'Приглашение готово':'Пригласить сотрудника'}/>
      <Dialog.Body>
        {dialog==='invite'&&(link?<div className="auth-fields"><Text>Перешлите ссылку сотруднику. Она действует 15 минут.</Text>
          <div className="copy-link"><TextInput size="l" readOnly value={link} controlProps={{'aria-label':'Ссылка приглашения'}}/><ClipboardButton text={link} size="l" aria-label="Скопировать ссылку"/></div></div>:
          <form id="invite-member" className="auth-fields" onSubmit={e=>{e.preventDefault();const data=values(e.currentTarget);
            void action.run(async()=>{
              const result=await post('invite',data);
              if(result.needsCode){setInviteUntil(0);setNeedsCode(true);return;}
              setInviteUntil(result.inviteUntil);setLink(result.link);
            });}}>
            <LoginField invite/><Text color="secondary">У сотрудника будет полный доступ к панели.</Text>
            {needsCode&&<CodeField confirm/>}</form>)}
        {dialog==='disable'&&<Text>Пользователь {target} выйдет из панели на всех устройствах.</Text>}
        <Message error={action.error}/>
      </Dialog.Body>
      <Dialog.Footer textButtonCancel={link?undefined:'Отмена'} onClickButtonCancel={close}
        textButtonApply={dialog==='disable'?'Отключить доступ':link?'Готово':'Создать ссылку'} loading={action.busy}
        propsButtonApply={dialog==='disable'?{view:'outlined-danger'}:link?{}:{type:'submit',form:'invite-member'}}
        onClickButtonApply={dialog==='disable'?()=>void action.run(async()=>{setMembers((await post('disable',{target})).members);setDialog(null);}):link?close:undefined}/>
    </Dialog>
  </section>;
}
function Account(){
  return <main className="account-shell"><header><img className="admin-logo" src={logo} alt="Томедия Admin"/>
    {initial.screen==='team'&&<Button href="/" view="outlined">К расписанию</Button>}</header>
    {initial.screen==='reader'?<ReaderAccess/>:initial.screen==='team'?<Team/>:<Login setup={initial.screen==='setup'}/>}</main>;
}
createRoot(document.getElementById('root')!).render(<Provider theme="system" lang="ru"><Account/></Provider>);
