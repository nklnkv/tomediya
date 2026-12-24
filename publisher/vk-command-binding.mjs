// Public verification material only. The matching private key is not deployed.
import {createPublicKey} from 'node:crypto';
export const commandVerifier=createPublicKey({type:'spki',format:'der',
  key:Buffer.from('MCowBQYDK2VwAyEAFfbjN/xvuaweXgSq4o/Igt267xnzuJZIJOegjRs+ejk=','base64')});
export const accountBinding='65720a9377748f19167d7842a7118817d037c9d28b75e58de56fc49650384bbb';
