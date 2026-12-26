import {access,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {unzipSync,zipSync,strFromU8,strToU8} from 'fflate';
import {templateDirectory} from '../../card-data-paths.mjs';
import {customSet,listTemplates,manageTemplate} from '../template-library.mjs';

// Install once per data volume. Later uploads, renames and deletions belong to the editor.
export async function installBundledTemplates({restoreFourComedians=false}={}){
  if(!restoreFourComedians){
    await install('битва','battle.zip','.installed-battle-v1');
    await install('шоу для женщин','womens-show.zip','.installed-womens-show-v1');
    await install('съёмка сольника','solo-recording.zip','.installed-solo-recording-v1');
    await install('денежный стендап','money-standup.zip','.installed-money-standup-v1');
    await install('большая жирная викторина','bzhv.zip','.installed-bzhv-v1');
    await updateFormats('съёмка сольника','solo-recording','.updated-solo-recording-site-v2',{site:'e3336a2eade78221e8bdd0b4bf26279496a59396d36bca84dcc991c150d2c181'});
    const icons=[
      ['съёмка сольника','solo-recording','19cb30b1fb253a2df3fda36a0cfd81c3e8bfc79aec2a94fbacb423cc6fe14695'],
      ['битва','battle','a4ea24e436c0fe1e2beacb15cc78ebe1b67762d5a63db8383ec120181ac5fdd2'],
      ['денежный стендап','money-standup','33c5d109357875a44e333d74342efa82d462e292b7e13bab9e21257f9131f718'],
      ['шоу для женщин','womens-show','7503ea347d60b0c9969db511ae2bb3dc0abb774c2488c1792091ca834f847e07']
    ];
    for(const [key,bundle,hash] of icons)await updateFormats(key,bundle,'.updated-'+bundle+'-icon-v2',{important:hash});
    await updateFormats('битва','battle','.updated-battle-art-v3',{
      site:'a30ba65a09ee144b3b6e76b496b439693ee6ac845f393a887d9c764951611c11',
      qtickets:'772ab73a3a7b0ae66a4c864b651466a5bb7463ef42ce9ddf656fd16056d19796',
      post:'ebb0be69ac9fa7f679d741f33b0aa112edb1f6aa7a528792fce11411e1e16998',
      story:'7368e1f948861205be687e3263cbf04a06218e66ac7b0885cae5061d71821225',
      important:'d294c593e7437112752d9b30437011ec9d09e7f30ff0c5374b87587b66b8fd0b'
    });
    await updateFormats('съёмка сольника','solo-recording','.updated-solo-recording-art-v3',{
      site:'9ca450684fb239b1f3a069198d068757fe50a1c9bb6c6d9abdcf86fc80456059',
      qtickets:'8f29f683e1b977f3b8bf2c7819e3a5e4f42e7928e9a5bdb3e9f493071cb89bb0',
      post:'fc5c519aa96c4b88b8fa4d8d2f208c61cf7d91765069d6f8e7edc422d7009bb4',
      story:'54b16603b076f9dfadf29dc3f04795aab439829eb914ecc75cba9e13a87488d5',
      important:'dff89205b9f6834d0a0348c1a5771105426a546c4f2cb863b981d46c4faf6b76'
    });
  }
  await install('пьяные комики','four-comedians.zip',restoreFourComedians?'.restored-four-comedians-stage-20261209':'.installed-four-comedians-v1');
}
async function updateFormats(key,bundle,markerName,originalHashes){
  const marker=join(templateDirectory(),markerName);
  if(await access(marker).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;}))return;
  const entry=(await listTemplates()).find(item=>item.key===key);
  const set=entry?.id&&await customSet(key);
  // Editors may have replaced individual formats since installing the bundle.
  const formats=Object.keys(originalHashes).filter(format=>{
    const html=set?.web?.[format]?.html??set?.[format];
    return typeof html==='string'&&createHash('sha256').update(html).digest('hex')===originalHashes[format];
  });
  if(formats.length){
    const files=unzipSync(await readFile(new URL(bundle+'.zip',import.meta.url)));
    const manifest=JSON.parse(strFromU8(files['manifest.json']));
    const variants=manifest.variants.filter(v=>formats.includes(v.format));
    const selected=Object.fromEntries(variants.map(v=>[v.file,files[v.file]]));
    const archive=zipSync({...selected,'manifest.json':strToU8(JSON.stringify({...manifest,variants}))});
    await manageTemplate({key,action:'bundle',archive:Buffer.from(archive).toString('base64'),apply:true,revision:entry.id});
  }
  await writeFile(marker,'1\n');
}
async function install(name,filename,markerName){
  const directory=templateDirectory(),marker=join(directory,markerName);
  if(await access(marker).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;}))return;
  if(!(await listTemplates()).some(entry=>entry.key.trim().replace(/\s+/g,' ').toLocaleLowerCase('ru')===name)){
    const archive=await readFile(new URL(filename,import.meta.url),'base64');
    await manageTemplate({name,action:'bundle',archive,apply:true,revision:'new'});
  }
  await mkdir(directory,{recursive:true});
  await writeFile(marker,'1\n');
}
