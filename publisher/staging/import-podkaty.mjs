import {readFile} from 'node:fs/promises';
import {listTemplates,manageTemplate} from '../template-library.mjs';

// Only replace the staging revision that was reviewed with the source Figma set.
// A later upload or a previous successful migration already has a different id.
export async function importPodkaty(){
  const revision='21007eb2-7a33-4591-8830-5b8fcc7fedb0';
  const entry=(await listTemplates()).find(template=>template.id===revision);
  if(!entry)return;
  const archive=await readFile(new URL('podkaty.zip',import.meta.url),'base64');
  await manageTemplate({key:entry.key,action:'bundle',archive,apply:true,revision});
}
