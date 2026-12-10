import {readFile} from 'node:fs/promises';
import {listTemplates,manageTemplate} from '../template-library.mjs';

// Only replace the staging revision that was reviewed with the source Figma set.
// A later upload or a previous successful migration already has a different id.
export async function importPodkaty(){
  const revisions=['21007eb2-7a33-4591-8830-5b8fcc7fedb0','aacfcd3d-423e-428b-8cf2-b17568f8dad4','62389c7b-a5f2-43ca-bc99-687f353d4eec','99a161e6-bd02-4544-b1f5-92015066e10e'];
  const entry=(await listTemplates()).find(template=>revisions.includes(template.id));
  if(!entry)return;
  const archive=await readFile(new URL('podkaty.zip',import.meta.url),'base64');
  await manageTemplate({key:entry.key,action:'bundle',archive,apply:true,revision:entry.id});
}
