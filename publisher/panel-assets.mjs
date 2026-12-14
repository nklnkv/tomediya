import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';

const compress=promisify(gzip);
const assets=new Map();
// Built assets are immutable for the lifetime of a panel process. HTML and API responses never enter this cache.
export async function sendPanelAsset(req,res,file,type){
  if(!assets.has(file)){
    const task=readFile(new URL(file,import.meta.url)).then(bytes=>({
      bytes,etag:'W/"'+createHash('sha256').update(bytes).digest('hex')+'"'
    })).catch(e=>{assets.delete(file);throw e;});
    assets.set(file,task);
  }
  const asset=await assets.get(file);
  const headers={'Content-Type':type,'Cache-Control':'private, no-cache',ETag:asset.etag,Vary:'Accept-Encoding'};
  if(req.headers['if-none-match']===asset.etag){
    res.writeHead(304,headers);return res.end();
  }
  let body=asset.bytes;
  if(/\.(js|css)$/.test(file)&&/(^|,)\s*gzip\s*(,|$)/i.test(req.headers['accept-encoding']||'')){
    asset.compressed??=compress(asset.bytes);
    body=await asset.compressed;
    headers['Content-Encoding']='gzip';
  }
  res.writeHead(200,{...headers,'Content-Length':body.length});res.end(body);
}
