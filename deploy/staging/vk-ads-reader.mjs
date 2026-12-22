// Run by the VPS administrator only. The VK credentials are never read here.
import {randomBytes,createHash} from 'node:crypto';
import {writeFile,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {publisherStateDirectory} from '../../card-data-paths.mjs';
const action=process.argv[2];
if(process.env.PUBLISHER_ORIGIN!=='https://panel.stage.tomediya.ru'||!['grant','revoke'].includes(action)){
  console.error('В контейнере тестовой панели укажите grant или revoke.');
  process.exit(1);
}
const dest=join(publisherStateDirectory,'vk-ads-reader.json');
if(action==='revoke'){
  await unlink(dest).catch(e=>{if(e.code!=='ENOENT')throw e;});
}else{
  if(process.stdout.isTTY)throw Error('Направьте вывод в хранилище секретов, не на экран.');
  const token=randomBytes(32).toString('base64url');
  const grant={id:'ads-codex-'+randomBytes(6).toString('hex'),
    hash:createHash('sha256').update(token).digest('hex'),expiresAt:Date.now()+60*60*1000};
  const temp=dest+'.'+grant.id;
  await writeFile(temp,JSON.stringify(grant),{mode:0o600,flag:'wx'});
  await rename(temp,dest);
  process.stdout.write(token);
}
