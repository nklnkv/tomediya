import React,{useState} from 'react';
import {Alert,Button,Icon,SegmentedRadioGroup,Text} from '@gravity-ui/uikit';
import {ArrowUpRight} from '@gravity-ui/icons';
import {api} from './api';

const services={
  provod:{label:'provod.ai',balance:'https://app.provod.ai/balance'},
  aitunnel:{label:'AITUNNEL',balance:'https://aitunnel.ru/panel/purchase'},
};
export type PhotoProvider=keyof typeof services;
export const providerName=(id:PhotoProvider='provod')=>services[id].label;

const storageKey='tomediya.photoProvider';
export function savedPhotoProvider():PhotoProvider{
  try{return localStorage.getItem(storageKey)==='aitunnel'?'aitunnel':'provod';}
  catch{return 'provod';}
}

type Props={value:PhotoProvider;onChange:(provider:PhotoProvider)=>void;busy:boolean};
export function PhotoProviderControl({value,onChange,busy}:Props){
  const [checking,setChecking]=useState(false);
  const [result,setResult]=useState<{ok:boolean;text:string}>();
  const {label,balance}=services[value];
  function select(id:string){
    if(id!=='provod'&&id!=='aitunnel')return;
    setResult(undefined);
    onChange(id);
    try{localStorage.setItem(storageKey,id);}catch{/* Keep the in-memory selection. */}
  }
  async function check(){
    setChecking(true);
    setResult(undefined);
    try{
      await api(value+'-check',{});
      setResult({ok:true,text:label+' принял ключ панели. Генерацию не запускали.'});
    }catch(e){setResult({ok:false,text:e instanceof Error?e.message:'Не удалось проверить связь с '+label+'.'});}
    finally{setChecking(false);}
  }
  return <div className="photo-provider">
    <div className="photo-provider-row">
      <div className="photo-provider-group">
        <Text variant="body-2" id="photo-provider-label">Обработка фото</Text>
        <SegmentedRadioGroup name="photo-provider" aria-labelledby="photo-provider-label" value={value}
          onUpdate={select} disabled={checking}>
          <SegmentedRadioGroup.Option value="provod">provod.ai</SegmentedRadioGroup.Option>
          <SegmentedRadioGroup.Option value="aitunnel">AITUNNEL</SegmentedRadioGroup.Option>
        </SegmentedRadioGroup>
      </div>
      <div className="photo-provider-group">
        <Button view="outlined" disabled={busy} loading={checking} onClick={()=>void check()}
          title="Проверить подключение и ключ без генерации фото">Проверить ключ</Button>
        <Button view="flat" href={balance} target="_blank" rel="noopener noreferrer" title={'Баланс '+label}>
          Баланс <Icon data={ArrowUpRight} size={14}/>
        </Button>
      </div>
    </div>
    {result&&<div role={result.ok?'status':'alert'}><Alert theme={result.ok?'success':'danger'}
      message={result.text} onClose={()=>setResult(undefined)}/></div>}
  </div>;
}
