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
type Reader={id:string;expiresAt:number;fingerprint:string;renewable:boolean};
type Screen={screen:'login'|'setup'|'team'|'reader';name?:string;members?:Member[];inviteUntil?:number;
  canManageReader?:boolean;reader?:Reader|null;readerRevision?:string;freshUntil?:number;creationReserved?:boolean};
const initial:Screen=JSON.parse(document.getElementById('account-data')!.textContent!);
const invitation=location.hash.slice(1);
const readerLink=/^[0-9a-f]{64}$/.test(invitation)?invitation:'';
const readerLogin=initial.screen==='login'&&location.origin==='https://panel.stage.tomediya.ru'&&
  new URLSearchParams(location.search).get('next')==='vk-reader';
const readerPage='/account/vk-reader';
if(invitation)history.replaceState(null,'',location.pathname);

const probeUnknown='Результат проверки неизвестен. Не повторяйте её. Проверьте наличие, название и статус кампании в VK Рекламе.';
class CreationReserved extends Error {}
async function post(action:string,data:Record<string,string>={}){
  const confirming=action==='vk-probe'&&(data.action==='confirm'||data.action==='create');
  const response=await fetch('/account/'+action,{method:'POST',body:new URLSearchParams(data),
    redirect:action==='vk-probe'?'error':'follow'}).catch(error=>{throw confirming?Error(probeUnknown):error;});
  const result=await response.json().catch(()=>null);
  if(confirming){
    if(!result||response.status>=500)throw Error(probeUnknown);
    if(data.action==='create'&&!response.ok&&result.creationReserved===true)
      throw new CreationReserved(result.error||'Попытка создания уже зарегистрирована.');
    if(!response.ok)throw Error(typeof result.error==='string'&&result.error?result.error:'Панель отклонила запрос. Проверьте доступ и код подтверждения.');
  }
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
    {readerLogin&&<Text color="secondary">После входа вы сможете проверить доступ к отчёту VK Рекламы.</Text>}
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
type ProbePreview={id:number;name:string;temporary:string;nonce:string};
function VkProbe(){
  const [open,setOpen]=useState(false),[preview,setPreview]=useState<ProbePreview>();
  const [creating,setCreating]=useState(false),[created,setCreated]=useState<number>();
  const [reserved,setReserved]=useState(initial.creationReserved===true);
  const [verified,setVerified]=useState<number>();
  const confirming=useRef(false);
  const action=useAction();
  function inspect(id:string){
    void action.run(async()=>{
      const result=await post('vk-probe',{action:'preview',id});
      if(result.id!==Number(id)||result.name!=='Томедия VK TEST'||!result.temporary||!result.nonce)
        throw Error('Панель не подтвердила тестовую кампанию.');
      setPreview(result);
    });
  }
  function confirm(code:string){
    if((!preview&&!creating)||confirming.current||action.busy)return;
    confirming.current=true;
    setPreview(undefined);
    void action.run(async()=>{
      if(creating){
        const result=await post('vk-probe',{action:'create',code}).catch(error=>{
          if(error instanceof CreationReserved||error.message===probeUnknown){
            setReserved(true);
            setCreating(false);
          }
          throw error;
        });
        if(result.created!==true||result.verified!==true||result.name!=='Томедия VK TEST'||
          !Number.isSafeInteger(result.id)||result.id<=0||result.id>4294967295)throw Error(probeUnknown);
        setCreated(result.id);
        setCreating(false);
        return;
      }
      if(!preview)return;
      const result=await post('vk-probe',{action:'confirm',nonce:preview.nonce,code});
      if(result.verified!==true||result.id!==preview.id)throw Error(probeUnknown);
      setVerified(preview.id);
    }).finally(()=>{confirming.current=false;});
  }
  return <div id="vk-probe" className="auth-fields">
    <Text color="secondary">Это отдельная ручная проверка на пустой кампании. Для работы рекламного чата она не нужна.</Text>
    <Button view="outlined" aria-expanded={open} disabled={action.busy} onClick={()=>{
      setOpen(!open);setPreview(undefined);setCreating(false);
    }}>{open?'Свернуть проверку':'Проверка записи в VK'}</Button>
    {open&&action.error!==probeUnknown&&(verified?<div role="status"><Alert theme="success"
      message={`VK подтвердил переименование кампании №${verified} и возврат исходного названия. Кампания остановлена.`}/></div>:
      action.busy?<Text role="status">{creating?'Создаём и проверяем кампанию…':confirming.current?'Проверяем переименование и возврат названия…':'Проверяем кампанию…'}</Text>:
      (creating||preview)?<form key="confirm" className="auth-fields" onSubmit={e=>e.preventDefault()}>
        {preview?<><Text as="h2" variant="subheader-2">Кампания №{preview.id} остановлена, групп нет</Text>
          <Text>Панель изменит название «{preview.name}» на «{preview.temporary}», проверит его в VK и вернёт исходное. Команды запуска и изменения бюджета не отправляются.</Text>
          <Alert theme="warning" message="При сбое временное название может сохраниться. Пока идёт проверка, не редактируйте кампанию."/>
          <Text>Введите новый код из приложения в течение двух минут.</Text>
        </>:<><Text as="h2" variant="subheader-2">Создать «Томедия VK TEST»</Text>
          <Text>В кабинете VK появится пустая кампания со статусом «Остановлена» (blocked). Без групп, объявлений, показов и расходов.</Text>
          <Alert theme="warning" message="Создать кампанию можно только один раз. Для переименования понадобится отдельное подтверждение."/>
          <Text>Введите новый код из приложения.</Text>
        </>}
        <CodeField confirm id={creating?'create-code':'probe-code'}/>
        <Button type="button" view="action" size="l" onClick={e=>{
          const form=e.currentTarget.closest('form');
          if(form?.reportValidity())confirm(values(form).code);
        }}>{creating?'Создать остановленной':'Переименовать и вернуть'}</Button>
        <Button type="button" view="flat-secondary" onClick={()=>{setPreview(undefined);setCreating(false);action.clear();}}>Отмена</Button>
      </form>:created?<div className="auth-fields">
        <div role="status"><Alert theme="success" message={`Кампания «Томедия VK TEST» создана. ID ${created}. Кампания остановлена, групп нет.`}/></div>
        <Button view="outlined" size="l" onClick={()=>inspect(String(created))}>Предпросмотр переименования</Button>
        <Text color="secondary">Переименование потребует нового кода из приложения.</Text>
      </div>:<form key="inspect" className="auth-fields" onSubmit={e=>{e.preventDefault();inspect(values(e.currentTarget).id);}}>
        <Text>Нужна отдельная кампания «Томедия VK TEST», остановленная с момента создания, без групп и объявлений. Права рекламного чата останутся прежними.</Text>
        <div className="account-field"><label htmlFor="probe-id">ID тестовой кампании VK</label>
          <TextInput id="probe-id" name="id" size="l" autoComplete="off"
            controlProps={{required:true,pattern:'[1-9][0-9]{0,9}',maxLength:10,inputMode:'numeric'}}/></div>
        <Button type="submit" view="outlined" size="l">Проверить без изменений</Button>
        {reserved?<Text color="secondary">Попытка создания уже зарегистрирована. Повторная отправка заблокирована.</Text>:
          <Button type="button" view="flat-secondary" size="l" onClick={()=>{action.clear();setCreating(true);}}>Создать пустую кампанию</Button>}
      </form>)}
    <Message error={action.error}/>
  </div>;
}
function ReaderAccess(){
  const [reader,setReader]=useState(initial.reader);
  const [requested,setRequested]=useState(readerLink);
  const [needsCode,setNeedsCode]=useState(Date.now()>=(initial.freshUntil??0));
  const [notice,setNotice]=useState('');
  const action=useAction();
  const fingerprint=requested.slice(0,12);
  const replacing=Boolean(requested&&reader&&reader.fingerprint!==fingerprint);
  const granting=Boolean(requested&&(!reader||replacing));
  const canRenew=Boolean(reader?.renewable&&!granting);
  const change=(operation:'grant'|'renew'|'revoke',fields:Record<string,string>={})=>action.run(async()=>{
    const data=await post('vk-reader',{action:operation,revision:reader?.id??initial.readerRevision??'',...fields});
    if(data.needsCode){setNeedsCode(true);return;}
    setReader(data.reader);setRequested('');
    setNotice(operation==='grant'?'Доступ открыт. Вернитесь в рекламный чат для проверки.':
      operation==='renew'?'Срок продлён. Ключ остался прежним.':'Доступ отозван.');
  });
  return <section className="access-card auth-form">
    <Text as="h1" variant="header-2">Отчёт VK Рекламы</Text>
    <Text>Сам по себе ключ позволяет только просматривать баланс, кампании, группы, объявления и статистику.</Text>
    <Text>С отдельной подписью рекламный чат может создавать остановленные кампании и менять созданную им рекламу. Запуск рекламы недоступен.</Text>
    {notice&&<div role="status"><Alert theme="success" message={notice}/></div>}
    {reader?<div className="auth-fields">
      <Text color="secondary">Доступ до {new Date(reader.expiresAt).toLocaleString('ru-RU',{dateStyle:'long',timeStyle:'short',timeZone:'Asia/Tomsk'})} по Томску</Text>
      <Text>Текущий отпечаток <code>{reader.fingerprint}</code></Text>
    </div>:!granting&&<Text color="secondary">Нет активного доступа. Откройте ссылку из своего рекламного чата.</Text>}
    {invitation&&!readerLink&&<Alert theme="danger" message="Ссылка неполная. Откройте её заново из рекламного чата."/>}
    {granting&&<>
      <Text as="h2" variant="header-2"><code>{fingerprint}</code></Text>
      <Text>Сверьте эти 12 символов с отпечатком в своём рекламном чате. Подтверждайте только запрошенное вами подключение.</Text>
      {replacing&&<Alert theme="warning" message="После замены прежний ключ сразу перестанет работать."/>}
    </>}
    {(granting||canRenew)&&!notice&&<form className="auth-fields" onSubmit={e=>{
      e.preventDefault();
      const data=values(e.currentTarget);
      if(granting)data.hash=requested;
      void change(granting?'grant':'renew',data);
    }}>
      {needsCode&&<CodeField confirm/>}
      <Button type="submit" view={granting?'action':'outlined'} size="l" loading={action.busy}>
        {granting?(replacing?'Заменить доступ на 90 дней':'Разрешить чтение на 90 дней'):'Продлить на 90 дней с текущей даты'}
      </Button>
    </form>}
    {reader&&!granting&&<>
      <Text color="secondary">После отзыва доступа чат не сможет читать отчёт и отправлять команды управления рекламой.</Text>
      <Button view="outlined-danger" size="l" disabled={action.busy}
        onClick={()=>{if(window.confirm('Закрыть рекламному чату доступ к отчёту и командам управления рекламой?'))void change('revoke');}}>Отозвать доступ</Button>
    </>}
    <Message error={action.error}/>
    {!invitation&&<VkProbe/>}
    <Button view="flat-secondary" href="/account">К настройкам команды</Button>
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
    {initial.canManageReader&&<div className="logout"><Button href={readerPage} view="outlined">Доступ к отчёту VK Рекламы</Button></div>}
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
