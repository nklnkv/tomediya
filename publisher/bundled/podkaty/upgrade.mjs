import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {zipSync,strToU8} from 'fflate';
import {customSet,listTemplates,manageTemplate} from '../../template-library.mjs';

// Match the actual Figma rasters in existing imports. Keep all other editor changes.
const artwork = new Map([
  ['317416bac486bd5a89c77de69ca43edf689408e4cf20dc3195c7142782ada6e2','tile'],
  ['3147b774e664042742c3e99ab61d6219e8165346c3a69f257cca18912252829b','arrow'],
  ['2ebd92064836d5fb1badc1a1c22f3f620cf9fee4b6d0422113c1a0331eeeda13','heart'],
]);

export async function upgradePodkatyArtwork(){
  const sources=new Map();
  for(const name of artwork.values()){
    const data=await readFile(new URL(name+'.svg',import.meta.url));
    sources.set(name,'data:image/svg+xml;base64,'+data.toString('base64'));
  }
  for(const entry of await listTemplates()){
    if(!entry.id||!entry.key.toLowerCase().includes('подкаты'))continue;
    const set=await customSet(entry.key), variants=[], files={};
    for(const format of ['site','important']){
      const layout=set.web?.[format];
      if(!layout)continue;
      const html=layout.html.replace(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g,(url,b64)=>{
        const hash=createHash('sha256').update(Buffer.from(b64,'base64')).digest('hex');
        return sources.get(artwork.get(hash))||url;
      });
      if(html===layout.html)continue;
      const file=format+'.html';
      variants.push({format,file,label:format,size:layout.size,canvas:layout.canvas,iconOnly:layout.iconOnly});
      files[file]=strToU8(html);
    }
    if(!variants.length)continue;
    files['manifest.json']=strToU8(JSON.stringify({version:1,variants}));
    const archive=Buffer.from(zipSync(files)).toString('base64');
    await manageTemplate({key:entry.key,action:'bundle',archive,apply:true,revision:entry.id});
  }
}
