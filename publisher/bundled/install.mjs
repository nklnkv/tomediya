import {access,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {templateDirectory} from '../../card-data-paths.mjs';
import {listTemplates,manageTemplate} from '../template-library.mjs';

// Install once per data volume. Later uploads, renames and deletions belong to the editor.
export async function installBundledTemplates({restoreFourComedians=false}={}){
  if(!restoreFourComedians){
    await install('битва','battle.zip','.installed-battle-v1');
    await install('шоу для женщин','womens-show.zip','.installed-womens-show-v1');
    await install('съёмка сольника','solo-recording.zip','.installed-solo-recording-v1');
    await install('денежный стендап','money-standup.zip','.installed-money-standup-v1');
  }
  await install('пьяные комики','four-comedians.zip',restoreFourComedians?'.restored-four-comedians-stage-20261209':'.installed-four-comedians-v1');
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
