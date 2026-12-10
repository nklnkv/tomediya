import {OAuth2Client} from 'google-auth-library';
import {createHash,randomBytes} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {dataDir,readJSON,saveJSON} from './sources.mjs';
import {driveClientConfig,panelOrigin} from './drive.mjs';

export const calendarCallback='/oauth/calendar/callback';
const scopes=['calendar.events.readonly','calendar.calendarlist.readonly'].map(scope=>'https://www.googleapis.com/auth/'+scope);
const states=new Map();
const tokenFile=owner=>'calendar-token-'+createHash('sha256').update(owner).digest('hex')+'.json';
const config=async()=>await readJSON('calendar-client.json',null)??await driveClientConfig();
async function client(){
  const web=await config();
  if(!web?.client_id||!web.client_secret)throw Error('Сначала настройте веб-клиент Google OAuth.');
  return new OAuth2Client(web.client_id,web.client_secret,panelOrigin+calendarCallback);
}
export async function calendarSetup(web){
  if(await config())throw Error('Веб-клиент Google уже настроен.');
  if(typeof web?.client_id!=='string'||!web.client_id.endsWith('.apps.googleusercontent.com')||typeof web.client_secret!=='string'||!web.client_secret.trim())
    throw Error('Выберите JSON веб-клиента Google OAuth.');
  await writeFile(join(dataDir,'calendar-client.json'),JSON.stringify({client_id:web.client_id,client_secret:web.client_secret}),{flag:'wx',mode:0o600});
}
export async function calendarStatus(owner){
  return {configured:Boolean(await config()),connected:Boolean((await readJSON(tokenFile(owner),{})).refresh_token),redirectUri:panelOrigin+calendarCallback};
}
export async function calendarConnect(owner){
  const auth=await client();
  for(const [key,flow] of states)if(flow.expires<=Date.now())states.delete(key);
  const state=randomBytes(32).toString('hex');
  states.set(state,{owner,expires:Date.now()+600000});
  return {state,url:auth.generateAuthUrl({scope:scopes,state,access_type:'offline',prompt:'consent select_account'})};
}
export async function finishCalendarConnect(owner,query,cookies){
  const state=query.get('state'),flow=states.get(state);
  if(!flow||flow.owner!==owner||flow.expires<=Date.now()||!cookies.split(';').some(c=>c.trim()==='calendar_state='+state))
    throw Error('Сеанс подключения календаря истёк. Подключите аккаунт ещё раз.');
  states.delete(state);
  if(!query.get('code'))throw Error('Google не подтвердил подключение календаря.');
  const auth=await client();
  const {tokens}=await auth.getToken(query.get('code')).catch(()=>{throw Error('Не удалось завершить подключение в Google.');});
  if(!tokens.refresh_token||!scopes.every(scope=>tokens.scope?.split(' ').includes(scope)))throw Error('Разрешите чтение списка календарей и событий в Google.');
  await saveJSON(tokenFile(owner),{refresh_token:tokens.refresh_token,scope:tokens.scope});
}
export async function calendarReader(owner){
  const auth=await client();
  auth.setCredentials(await readJSON(tokenFile(owner),{}));
  const {token}=await auth.getAccessToken().catch(()=>{throw Error('Подключите Google Календарь заново.');});
  return async(resource,params)=>{
    const rows=[];
    let pageToken;
    do{
      const query=new URLSearchParams(params);
      if(pageToken)query.set('pageToken',pageToken);
      const r=await fetch('https://www.googleapis.com/calendar/v3/'+resource+'?'+query,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(30000)});
      if(!r.ok)throw Error('Google Календарь · HTTP '+r.status+'. Проверьте доступ к календарю и включение Google Calendar API в проекте OAuth.');
      const page=await r.json();
      rows.push(...(page.items??[]));pageToken=page.nextPageToken;
    }while(pageToken);
    return rows;
  };
}
export async function listCalendars(owner){
  const read=await calendarReader(owner);
  return (await read('users/me/calendarList',{maxResults:'250',minAccessRole:'reader',fields:'nextPageToken,items(id,summary,summaryOverride,primary)'}))
    .map(c=>({id:c.id,name:c.summaryOverride||c.summary,primary:Boolean(c.primary)}));
}
