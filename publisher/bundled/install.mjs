import {access,readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {templateDirectory} from '../../card-data-paths.mjs';
import {listTemplates,manageTemplate} from '../template-library.mjs';

// Install once per data volume. Later uploads, renames and deletions belong to the editor.
export async function installBundledTemplates({restoreFourComedians=false}={}){
  const directory=templateDirectory();
  const marker=join(directory,restoreFourComedians?'.restored-four-comedians-stage-20261209':'.installed-four-comedians-v1');
  if(await access(marker).then(()=>true,error=>{if(error.code!=='ENOENT')throw error;return false;}))return;
  const name='пьяные комики';
  if(!(await listTemplates()).some(entry=>entry.key.trim().toLowerCase()===name)){
    const archive=await readFile(new URL('four-comedians.zip',import.meta.url),'base64');
    await manageTemplate({name,action:'bundle',archive,apply:true,revision:'new'});
  }
  await mkdir(directory,{recursive:true});
  await writeFile(marker,'1\n');
}
