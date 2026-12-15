// Loaded only in the two disposable integration-test processes.
import http from 'node:http';
import https from 'node:https';

const mirror=new URL(process.env.TEST_SERVICE_ORIGIN);
function fixtureUrl(input){
  const url=new URL(input);
  if(url.hostname==='api.aitunnel.ru')return new URL('/aitunnel'+url.pathname+url.search,mirror);
  if(!['qtickets.ru','api.provod.ai','www.googleapis.com','calendar.google.com'].includes(url.hostname))throw Error('Unexpected external request: '+url.origin);
  return new URL(url.pathname+url.search,mirror);
}
const fetchLocal=globalThis.fetch;
globalThis.fetch=(url,options)=>fetchLocal(fixtureUrl(url),options);
https.get=(url,options,callback)=>http.get(fixtureUrl(url),options,callback);
