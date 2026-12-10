import {posterForRow} from './live-posters.mjs';
import {OAuth2Client} from 'google-auth-library';
import {randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {dataDir,readJSON,saveJSON,writePosterLink} from './sources.mjs';
import {normalizeName} from './model.mjs';
import {posterFormats,posterFile} from './render-posters.mjs';

const states=new Map();
const scope=['https://www.googleapis.com/auth/drive.file'];
const folderType='application/vnd.google-apps.folder';
export const panelOrigin=process.env.PUBLISHER_ORIGIN||'http://127.0.0.1:'+(process.env.PUBLISHER_PORT||3010);
export async function driveClientConfig(){
  const file=process.env.DRIVE_OAUTH_CLIENT_FILE||join(dataDir,'drive-client.json');
  let config;
  try{config=JSON.parse(await readFile(file,'utf8')).web;}catch(e){if(e.code!=='ENOENT')throw e;}
  return config;
}
async function client(){
  const config=await driveClientConfig();
  if(!config?.client_id||!config.client_secret)throw Error('Для подключения сохраните JSON веб-клиента Google OAuth в .publisher/drive-client.json.');
  return new OAuth2Client(config.client_id,config.client_secret,panelOrigin+'/oauth/drive/callback');
}
export async function connect(){
  const auth=await client();
  for(const [key,until] of states)if(until<Date.now())states.delete(key);
  const state=randomBytes(32).toString('hex');states.set(state,Date.now()+600000);
  return {state,url:auth.generateAuthUrl({scope,access_type:'offline',prompt:'consent',state})};
}
export async function callback(query,cookie){
  const state=query.get('state');
  if(!state||!cookie.split(';').some(p=>p.trim()==='drive_state='+state)||(states.get(state)||0)<Date.now())throw Error('Сеанс подключения истёк.');
  states.delete(state);
  if(!query.get('code'))throw Error('Google не подтвердил подключение.');
  const auth=await client();
  const {tokens}=await auth.getToken(query.get('code'));
  if(!tokens.refresh_token)throw Error('Google не выдал разрешение для фоновой загрузки.');
  await saveJSON('drive-token.json',{refresh_token:tokens.refresh_token,scope:tokens.scope});
}
export async function connected(){return Boolean((await readJSON('drive-token.json',{})).refresh_token);}
export async function driveAccessToken(){
  const auth=await client();auth.setCredentials(await readJSON('drive-token.json',{}));
  return (await auth.getAccessToken()).token;
}
export async function uploadPosters(id,job){
  const event=job?.streamExport?job:JSON.parse(await readFile(join(posterFile(id,'qtickets.png'),'..','event.json'),'utf8'));
  const token=await driveAccessToken();
  async function api(url,options={}){
    const r=await fetch('https://www.googleapis.com/'+url,{...options,headers:{Authorization:'Bearer '+token,...options.headers},signal:AbortSignal.timeout(90000)});
    if(!r.ok)throw Error('Google Диск: HTTP '+r.status+'. '+((await r.json().catch(()=>({}))).error?.message||'Проверьте доступ.'));
    return r.json();
  }
  async function ensure(key,name,mimeType,parent){
    const q="trashed=false and appProperties has { key='tomediya' and value='"+key+"' }"+(parent?" and '"+parent+"' in parents":"");
    const found=await api('drive/v3/files?'+new URLSearchParams({q,fields:'files(id,md5Checksum)',spaces:'drive'}));
    if(found.files.length)return found.files[0];
    const metadata={name,mimeType,appProperties:{tomediya:key},...(parent?{parents:[parent]}:{})};
    return api('drive/v3/files',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(metadata)});
  }
  const parent=process.env.DRIVE_POSTER_FOLDER_ID||(await ensure('smm-root','Томедия — афиши для СММ',folderType)).id;
  if(!/^[\w-]+$/.test(parent))throw Error('Неверный ID папки Диска.');
  const shared=event.scope==='qtickets';
  const identity=shared?['qtickets',event.separateKey||normalizeName(event.name)]:[event.separateKey||event.name,event.date,event.time];
  const key=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  const folderName=shared?event.name+' · Qtickets':[event.date,event.time,event.name].join(' · ');
  const {id:folder}=await ensure(key,folderName,folderType,parent);
  let fileLink;
  for(const format of event.formats||posterFormats(event.scope||'session')){
    const name=format+'.png';
    const bytes=event.streamExport?await posterForRow(event.row,{template:event.template,format},true):await readFile(posterFile(id,name));
    const {id:fid,md5Checksum}=await ensure(key+'-'+format,name,'image/png',folder);
    const checksum=createHash('md5').update(bytes).digest('hex');
    if(md5Checksum!==checksum){
      const saved=await api('upload/drive/v3/files/'+fid+'?uploadType=media&fields=id,md5Checksum',{method:'PATCH',headers:{'Content-Type':'image/png'},body:bytes});
      if(saved.md5Checksum!==checksum)throw Error('Google Диск не подтвердил содержимое файла '+name);
    }
    if(format==='qtickets'&&(shared||!event.scope)){
      if(!/^[\w-]+$/.test(fid))throw Error('Google Диск вернул неверный идентификатор файла.');
      fileLink='https://drive.google.com/file/d/'+fid+'/view';
    }
  }
  const driveUrl='https://drive.google.com/drive/folders/'+folder;
  if(!fileLink)return {driveUrl};
  try{await writePosterLink(event,fileLink);return {driveUrl,posterLink:fileLink};}
  catch(e){return {driveUrl,driveError:e.message};}
}
