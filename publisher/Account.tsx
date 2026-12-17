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
type Screen={screen:'login'|'setup'|'team';name?:string;members?:Member[];inviteUntil?:number};
const initial:Screen=JSON.parse(document.getElementById('account-data')!.textContent!);
const invitation=location.hash.slice(1);
if(invitation)history.replaceState(null,'',location.pathname);

async function post(action:string,data:Record<string,string>={}){
  const response=await fetch('/account/'+action,{method:'POST',body:new URLSearchParams(data)});
  const result=await response.json().catch(()=>null);
  if(!result)throw Error('Панель временно недоступна. Повторите попытку позже.');
  if(action==='invite'&&response.status===428)return {needsCode:true};
  if(!response.ok){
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
function CodeField({confirm=false}:{confirm?:boolean}){
  return <div className="account-field"><label htmlFor="code">{confirm?'Ваш код из аутентификатора':'Код из аутентификатора'}</label>
      <TextInput id="code" name="code" size="l" placeholder="6 цифр" autoComplete="one-time-code"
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
    {loadError?<><Message error={loadError}/><Button href="/account/login">Ко входу</Button></>:setup&&!details?<Spin/>:
      <div className="auth-columns">
        {details&&<div className="auth-factor"><Text as="h2" variant="subheader-2">Добавьте аккаунт {details.name}</Text>
          <Text color="secondary">Отсканируйте QR-код в приложении-аутентификаторе.</Text>
          <img className="account-qr" src={details.qr} alt="QR-код для аутентификатора"/>
          <Button view="flat" onClick={()=>setManual(!manual)}>{manual?'Скрыть ключ':'Ввести ключ вручную'}</Button>
          {manual&&<><code>{details.seed}</code><Text color="secondary">TOTP · 6 цифр · 30 секунд</Text></>}</div>}
        <form className="auth-fields" onSubmit={e=>{e.preventDefault();const data=values(e.currentTarget);
          void action.run(async()=>{await post(setup?'enroll':'login',details?{...data,invite:invitation,seed:details.seed}:data);location.replace('/');});}}>
          {setup?<Text as="h2" variant="subheader-2">Задайте пароль и подтвердите вход</Text>:<LoginField/>}
          <Credentials fresh={setup} login={details?.name}/><Message error={action.error}/>
          <Button type="submit" view="action" size="l" loading={action.busy}>{setup?'Активировать аккаунт':'Войти'}</Button>
        </form></div>}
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
    {initial.screen==='team'?<Team/>:<Login setup={initial.screen==='setup'}/>}</main>;
}
createRoot(document.getElementById('root')!).render(<Provider theme="system" lang="ru"><Account/></Provider>);
