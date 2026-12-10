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
    await updateSoloRecordingSite();
    await install('денежный стендап','money-standup.zip','.installed-money-standup-v1');
  }
  await install('пьяные комики','four-comedians.zip',restoreFourComedians?'.restored-four-comedians-stage-20261209':'.installed-four-comedians-v1');
}
async function updateSoloRecordingSite(){
  const marker=join(templateDirectory(),'.updated-solo-recording-site-v2');
  if(await access(marker).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;}))return;
  const key='съёмка сольника';
  const entry=(await listTemplates()).find(item=>item.key===key);
  const previous=entry?.id&&(await customSet(key))?.web?.site?.html;
  // Only migrate the original site layout. Editors may have replaced individual formats.
  if(previous&&createHash('sha256').update(previous).digest('hex')==='e3336a2eade78221e8bdd0b4bf26279496a59396d36bca84dcc991c150d2c181'){
    const files=unzipSync(await readFile(new URL('solo-recording.zip',import.meta.url)));
    const manifest=JSON.parse(strFromU8(files['manifest.json']));
    const site=manifest.variants.find(variant=>variant.format==='site');
    const archive=zipSync({[site.file]:files[site.file],'manifest.json':strToU8(JSON.stringify({...manifest,variants:[site]}))});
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
