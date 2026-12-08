import {ZxcvbnFactory} from '@zxcvbn-ts/core';
import {adjacencyGraphs,dictionary as common} from '@zxcvbn-ts/language-common';
import {dictionary as russian,translations} from '@zxcvbn-ts/language-ru';
import {dictionary as english} from '@zxcvbn-ts/language-en';

const estimator=new ZxcvbnFactory({
  translations,graphs:adjacencyGraphs,dictionary:{...common,...english,...russian}
});
self.onmessage=({data})=>{
  const {score,feedback}=estimator.check(data.password,[data.login,'Томедия','Tomediya']);
  self.postMessage({id:data.id,score,hint:feedback.suggestions[0]||''});
};
