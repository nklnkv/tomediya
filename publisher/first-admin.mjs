import {openAccess} from './access.mjs';
const origin=new URL(process.env.PUBLISHER_ORIGIN);
if(origin.protocol!=='https:')throw Error('Укажите HTTPS-адрес панели в PUBLISHER_ORIGIN.');
const store=openAccess();
try{
  const key=store.invite(null,process.argv[2]||'admin');
  console.log(origin.origin+'/account/setup#'+key);
}finally{store.close();}
