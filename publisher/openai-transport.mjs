import {Agent,buildConnector} from 'undici';

const origin='https://api.openai.com';
const relay=process.env.OPENAI_TLS_RELAY;
let dispatcher;
if(relay){
  const target=new URL('tcp://'+relay);
  if(!target.port||target.pathname||target.username||target.password||target.search||target.hash)
    throw Error('OPENAI_TLS_RELAY должен содержать адрес и порт.');
  const connect=buildConnector({});
  dispatcher=new Agent({connect(options,callback){
    return connect({...options,hostname:target.hostname,port:target.port,servername:'api.openai.com'},callback);
  }});
}

export function openaiFetch(path,options){
  const url=new URL(path,origin);
  if(url.origin!==origin)throw Error('Недопустимый адрес OpenAI.');
  return fetch(url.href,{...options,redirect:'error',dispatcher});
}
