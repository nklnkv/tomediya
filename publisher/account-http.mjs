import {readFile} from 'node:fs/promises';
import {revision} from './release-revision.mjs';
import QRCode from 'qrcode';
import {lifetime,newSeed} from './access.mjs';

const cookie='__Host-publisher';
const publicAssets=new Map([
  ['/account/password-strength.js',['./dist/password-strength.js','text/javascript']],
  ['/account/ui.js',['./dist/account.js','text/javascript']],
  ['/account/ui.css',['./dist/account.css','text/css']],
  ['/account/session.js',['./account-client.js','text/javascript']]
]);
function page(screen,data){
  const payload=JSON.stringify({screen,...data}).replaceAll('<','\\u003c');
  const title={team:'Команда',login:'Вход в панель',setup:'Настройка входа'}[screen];
  return '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+' · Томедия</title><link rel="stylesheet" href="/account/ui.css"><div id="root"></div><script type="application/json" id="account-data">'+payload+'</script><script defer src="/account/ui.js"></script><script defer src="/account/session.js"></script></html>';
}
async function fields(req){
  if(req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded')throw Error('Неверный формат формы.');
  let length=0;const parts=[];
  for await(const part of req){length+=part.length;if(length>8192)throw Error('Форма слишком большая.');parts.push(part);}
  return new URLSearchParams(Buffer.concat(parts).toString());
}
const writes=new Set([
  'important-order','binding-review','binding-save',
  'calendar-client','calendar-connect','calendar-review','calendar-analyze','calendar-save','schedule-save','delete-draft','delete-session','templates','template-manage','comedians','replace-portrait','export-poster',
  'week-assets','photo-source','drive-upload','publish','publish-session','publish-cover','update-event-field','import-event-description','reconcile',
  'sync-ids','result','render-posters','drive-connect'
].map(path=>'/api/'+path));
const reads=new Set(['calendar-status','calendar-list','important-order','schedule-record','templates','poster-jobs','web-template','template-preview','live-poster','drive-status','comedians','preview'].map(p=>'/api/'+p));
export function accountGate(store,origin){
  return async function gate(req,res,path){
    const key=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
    const who=store.identity(key);
    const actor=who?.name;
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('Referrer-Policy','same-origin');
    const redirect=location=>{res.writeHead(303,{Location:location});res.end();};
    const html=(screen,data={})=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(page(screen,data));};
    const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));};
    const reject=(status,error)=>json(status,{error});
    const setSession=(value,seconds)=>res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+seconds);
    if(path.startsWith('/account/')||path==='/account'){
      if(req.method==='GET'){
        if(path==='/account/status'){res.writeHead(who?204:401);res.end();return;}
        if(publicAssets.has(path)){
          const [file,type]=publicAssets.get(path);
          res.setHeader('Content-Type',type);
          res.end(await readFile(new URL(file,import.meta.url)));return;
        }
        if(path==='/account/login'){
          if (/^[0-9a-f]{40}$/.test(revision)) res.setHeader('X-Release-Revision',revision);
          return html('login');
        }
        if(path==='/account/join'||path==='/account/setup')return html('setup');
        if(!who)return redirect('/account/login');
        if(path==='/account')return html('team',{name:actor,members:store.members(),inviteUntil:who.inviteUntil});
        return reject(404,'Страница не найдена.');
      }
      if(req.method!=='POST'||req.headers.origin!==origin)return reject(403,'Недопустимый источник запроса.');
      try{
        const f=await fields(req),value=name=>f.get(name)||'';
        const name=value('name').trim().toLowerCase().slice(0,80),invite=value('invite');
        if(path==='/account/setup'){
          const member=store.lookup(invite),seed=newSeed();
          const issuer='Томедия';
          const label=encodeURIComponent(issuer)+':'+encodeURIComponent(member.name);
          const parameters=new URLSearchParams({secret:seed,issuer,algorithm:'SHA1',digits:'6',period:'30'});
          const qr=await QRCode.toDataURL('otpauth://totp/'+label+'?'+parameters,{margin:4,scale:6});
          return json(200,{name:member.name,qr,seed});
        }
        if(path==='/account/enroll'||path==='/account/login'){
          let member=name,seed=value('seed');
          if(path.endsWith('/enroll'))member=await store.enroll(invite,value('password'),value('seed'),value('code'));
          else{try{seed=await store.verify(name,value('password'),value('code'));}catch(e){if(e.message.startsWith('Проверьте'))store.log(name,'login','','denied');throw e;}}
          setSession(store.session(member,seed),lifetime/1000);return json(200,{ok:true});
        }
        if(!who)return reject(401,'Войдите в панель.');
        if(!store.identity(key))return reject(401,'Сеанс завершён.');
        if(path==='/account/logout'){store.logout(key);store.log(actor,'logout');setSession('',0);return json(200,{ok:true});}
        if(path==='/account/activity'){store.touch(key);res.writeHead(204);res.end();return;}
        if(path==='/account/invite'){
          const current=store.identity(key);
          if(!current)return reject(401,'Сеанс завершён.');
          if(Date.now()>=current.inviteUntil){
            if(!current.canConfirm)return reject(401,'Для обновления старого сеанса войдите ещё раз.');
            if(!value('code'))return reject(428,'Для приглашения введите свежий код.');
            store.confirmInvite(key,actor,value('code'));
          }
          return json(201,{link:origin+'/account/setup#'+store.invite(actor,name),inviteUntil:store.identity(key).inviteUntil});
        }
        if(path==='/account/disable'){
          store.disable(actor,value('target'));return json(200,{members:store.members()});
        }
        return reject(404,'Страница не найдена.');
      }catch(e){return reject(400,e.message);}
    }
    if(!who){if(path==='/')return redirect('/account/login');return reject(401,'Сеанс завершён. Войдите в панель.');}
    if(req.method==='GET'){
      if(path==='/oauth/drive/callback'||path==='/oauth/calendar/callback'){store.log(actor,path);return who;}
      if(reads.has(path)||path==='/figma-template-plugin.zip'||path==='/'||/^\/[\w.-]+\.(?:js|css|woff2?|svg|html)$/.test(path)||/^\/(?:event-cards|portraits|rendered|preview-photo)\//.test(path)||path==='/MartianGrotesk.ttf')return who;
    }
    if(req.method==='POST'&&writes.has(path)&&req.headers.origin===origin)return who;
    return reject(403,'Недопустимый запрос.');
  };
}
