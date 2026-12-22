// Run in the staging publisher process environment, never in the website service.
import {createVkAdsReport,serverCredentials} from '../../publisher/vk-ads.mjs';
import {publisherStateDirectory} from '../../card-data-paths.mjs';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {lstat,realpath,writeFile as saveConfig} from 'node:fs/promises';
import {join as pathFor} from 'node:path';

if(process.env.PUBLISHER_ORIGIN!=='https://panel.stage.tomediya.ru'){
  console.error('Проверка разрешена только в тестовой панели.');
  process.exit(1);
}
const install=process.argv[2]==='configure';
const destination=pathFor(publisherStateDirectory,'vk-ads.env');
async function promptOnServer(){
  const exists=await lstat(destination).then(()=>true,e=>e.code!=='ENOENT');
  if(exists||process.env.VK_ADS_CLIENT_ID||process.env.VK_ADS_CLIENT_SECRET||
    await realpath(publisherStateDirectory)!==publisherStateDirectory){
    console.error('Уже есть настройки или не подтверждён каталог панели. Ничего не перезаписываю.');
    process.exit(1);
  }
  if(!process.stdin.isTTY||!process.stderr.isTTY)process.exit(1);
  const terminal=createInterface({input:process.stdin,terminal:true,historySize:0,
    output:new Writable({write(_chunk,_encoding,done){done();}})});
  terminal.on('SIGINT',()=>{terminal.close();process.exit(130);});
  const values={};
  try{
    for(const name of ['VK_ADS_CLIENT_ID','VK_ADS_CLIENT_SECRET']){
      process.stderr.write(name+' (ввод скрыт) > ');
      const value=await terminal.question('');
      process.stderr.write('\n');
      if(!/^[!-~]{1,1024}$/.test(value)||value.includes("'")){
        console.error('Проверьте формат значения. Ничего не сохранено.');
        terminal.close();
        process.exit(1);
      }
      values[name]=value;
    }
  }finally{terminal.close();}
  return values;
}
const credentials=install?await promptOnServer():await serverCredentials(publisherStateDirectory);
const configured=Boolean(credentials.VK_ADS_CLIENT_ID?.trim()&&credentials.VK_ADS_CLIENT_SECRET?.trim());
const safe={configured,network:'not_checked',authenticated:false};
try{
  const response=await fetch('https://ads.vk.ru/api/v3/user.json?fields=id',{
    headers:{Accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(8000)
  });
  safe.http=response.status;
  safe.network='https';
  safe.json=Boolean(response.headers.get('content-type')?.includes('application/json'));
  await response.body?.cancel();
  if([401,403].includes(response.status)&&safe.json){
    safe.network='api_auth_required';
    const report=await createVkAdsReport({env:credentials,stateDir:publisherStateDirectory})();
    safe.status=report.status;
    safe.authenticated=report.authenticated;
    if(report.oauth)safe.oauth=report.oauth;
    if(report.permissions)safe.permissions=report.permissions;
    for(const key of ['account','balance','campaigns','groups','ads','statistics']){
      const part=report[key];
      if(part)safe[key]=part.ok?{ok:true,received:part.items?.length??part.rows?.length}:part;
    }
  }
}catch{safe.network=safe.http?'unexpected_response':'transport_failed';}
if(install){
  safe.saved=false;
  if(safe.authenticated&&safe.account?.ok){
    const text=Object.entries(credentials).map(([name,value])=>name+"='"+value+"'\n").join('');
    try{
      await saveConfig(destination,text,{mode:0o600,flag:'wx'});
      safe.saved=true;
    }catch{console.error('Не удалось создать файл настроек. Существующий файл не заменён.');}
  }
  if(!safe.saved)process.exitCode=2;
}
console.log(JSON.stringify(safe,null,2));
if(safe.status!=='ok')process.exitCode=2;
