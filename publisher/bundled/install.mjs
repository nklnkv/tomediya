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
    await updateWebFormat('съёмка сольника','solo-recording','site','.updated-solo-recording-site-v2','e3336a2eade78221e8bdd0b4bf26279496a59396d36bca84dcc991c150d2c181');
    const icons=[
      ['съёмка сольника','solo-recording','19cb30b1fb253a2df3fda36a0cfd81c3e8bfc79aec2a94fbacb423cc6fe14695'],
      ['битва','battle','a4ea24e436c0fe1e2beacb15cc78ebe1b67762d5a63db8383ec120181ac5fdd2'],
      ['денежный стендап','money-standup','33c5d109357875a44e333d74342efa82d462e292b7e13bab9e21257f9131f718'],
      ['шоу для женщин','womens-show','7503ea347d60b0c9969db511ae2bb3dc0abb774c2488c1792091ca834f847e07']
    ];
    for(const [key,bundle,hash] of icons)await updateWebFormat(key,bundle,'important','.updated-'+bundle+'-icon-v2',hash);
  }
  await install('пьяные комики','four-comedians.zip',restoreFourComedians?'.restored-four-comedians-stage-20261209':'.installed-four-comedians-v1');
}
async function updateWebFormat(key,bundle,format,markerName,originalHash){
  const marker=join(templateDirectory(),markerName);
  if(await access(marker).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;}))return;
  const entry=(await listTemplates()).find(item=>item.key===key);
  const previous=entry?.id&&(await customSet(key))?.web?.[format]?.html;
  // Only migrate the original bundled layout. Editors may have replaced individual formats.
  if(previous&&createHash('sha256').update(previous).digest('hex')===originalHash){
    const files=unzipSync(await readFile(new URL(bundle+'.zip',import.meta.url)));
    const manifest=JSON.parse(strFromU8(files['manifest.json']));
    const selected=manifest.variants.find(variant=>variant.format===format);
    const archive=zipSync({[selected.file]:files[selected.file],'manifest.json':strToU8(JSON.stringify({...manifest,variants:[selected]}))});
    await manageTemplate({key,action:'bundle',archive:Buffer.from(archive).toString('base64'),apply:true,revision:entry.id});
  }
  await writeFile(marker,'1\n');
}
async function install(name,filename,markerName){
  const directory=templateDirectory(),marker=join(directory,markerName);
  if(await access(marker).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;}))return;
  if(!(await listTemplates()).some(entry=>entry.key.trim().toLowerCase()===name)){
    const archive=await readFile(new URL(filename,import.meta.url),'base64');
    await manageTemplate({name,action:'bundle',archive,apply:true,revision:'new'});
  }
  await mkdir(directory,{recursive:true});
  await writeFile(marker,'1\n');
}
