import {useId,useState} from 'react';
import {Alert,Button,Checkbox,Dialog,Icon,Text,TextInput} from '@gravity-ui/uikit';
import {ArrowDown,ArrowUp,Plus,TrashBin} from '@gravity-ui/icons';
import {DatePicker} from '@gravity-ui/date-components';
import {dateTime} from '@gravity-ui/date-utils';
import './publish-dialog.css';

type Period={type:'date';from:string;to:string;value:string;manual?:true};
type Sales={type:'sales_count';count:string;value:string};
type Rule=Period|Sales|{type:'unsupported';kind:string};
type Tariff={name:string;base:number;rules:Rule[]};
export type Pricing={token:string;donorStart?:number;prices:Tariff[]};
type Session={start:number;rules:Rule[][]};
type Submission={token:string;shows:Session[]};
export type Submissions=Map<string,Submission>;
type Entry={key:string;title:string;start:number;pricing?:Pricing;issue?:string};
type Draft=Entry&{rules:Rule[][];shifted:boolean};
type Props={entries:Entry[];batch?:boolean;busy:boolean;stale?:boolean;close:()=>void;publish:(prices:Submissions)=>void};

const timeZone='Asia/Tomsk';
const when=new Intl.DateTimeFormat('ru-RU',{timeZone,day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
const local=(ms:number)=>dateTime({input:ms,timeZone}).format('YYYY-MM-DDTHH:mm:ss');
const instant=(localTime:string)=>Date.parse(localTime+'+07:00');
const money=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0});
function problem(rule:Rule){
  if(rule.type==='unsupported')return 'Правило «'+rule.kind+'» нельзя перенести через панель. Настройте сеанс в Qtickets или удалите это правило для новой даты.';
  if(rule.type==='sales_count'&&(!/^\d+$/.test(rule.count)||!Number.isSafeInteger(+rule.count)||+rule.count<1))
    return 'Укажите целое количество оплаченных билетов больше нуля.';
  if(rule.type==='date'&&!(instant(rule.from)<instant(rule.to)))return 'Начало периода должно быть раньше окончания.';
  const price=Number(rule.value.replace(',','.'));
  if(!/^\d+(?:[.,]\d{1,2})?$/.test(rule.value)||!(price>0)||!Number.isSafeInteger(Math.round(price*100)))
    return 'Укажите новую цену в рублях больше нуля, с точностью до копейки.';
}
function DateInput({label,value,update,disabled}:{label:string;value:string;update:(time:string)=>void;disabled:boolean}){
  return <DatePicker aria-label={label} label={label} timeZone={timeZone} disabled={disabled}
    format={value&&value.length>16&&!value.endsWith(':00')?'DD.MM.YYYY HH:mm:ss':'DD.MM.YYYY HH:mm'}
    value={value?dateTime({input:instant(value),timeZone}):null}
    onUpdate={v=>update(v?.format('YYYY-MM-DDTHH:mm:ss')??'')}/>;
}

function TariffRules({tariff,rules,start,change,disabled}:{tariff:Tariff;rules:Rule[];start:number;change:(rules:Rule[])=>void;disabled:boolean}){
  function move(index:number,delta:number){
    const result=rules.slice();
    [result[index],result[index+delta]]=[result[index+delta],result[index]];
    change(result);
  }
  return <section className="tariff" aria-label={tariff.name}>
    <div className="tariff-header">
      <Text variant="subheader-2">{tariff.name} · {money.format(tariff.base)}</Text>
      <div className="tools">
        <Button size="s" disabled={disabled} onClick={()=>change([...rules,{type:'date',from:'',to:local(start),value:'',manual:true}])}>
          <Icon data={Plus} size={14}/>По дате</Button>
        <Button size="s" disabled={disabled} onClick={()=>change([...rules,{type:'sales_count',count:'',value:''}])}>
          <Icon data={Plus} size={14}/>По продажам</Button>
      </div>
    </div>
    {rules.map((rule,i)=>{
      const update=(next:Rule)=>change(rules.map((r,j)=>i===j?next:r));
      const error=problem(rule);
      const hidden=rule.type==='sales_count'&&rules.slice(0,i).some(r=>r.type==='sales_count'&&+r.count<=+rule.count);
      return <div key={i+'-'+rule.type} className="price-rule">
        <div className="tariff-header">
          <Text variant="body-2">{i+1}. {rule.type==='date'?'В период':rule.type==='sales_count'?'По продажам':'Из Qtickets'}</Text>
          <div className="tools">
            {rules.length>1&&<>
              <Button view="flat" title="Выше" aria-label="Поднять правило" disabled={disabled||i===0} onClick={()=>move(i,-1)}><Icon data={ArrowUp}/></Button>
              <Button view="flat" title="Ниже" aria-label="Опустить правило" disabled={disabled||i===rules.length-1} onClick={()=>move(i,1)}><Icon data={ArrowDown}/></Button>
            </>}
            <Button view="flat-danger" title="Удалить для нового сеанса" aria-label="Удалить правило" disabled={disabled}
              onClick={()=>change(rules.filter((_,j)=>i!==j))}><Icon data={TrashBin}/></Button>
          </div>
        </div>
        {rule.type!=='unsupported'&&<div className="price-inputs">
          {rule.type==='date'?<>
            <DateInput label="С" value={rule.from} disabled={disabled} update={from=>update({...rule,from,manual:true})}/>
            <DateInput label="До" value={rule.to} disabled={disabled} update={to=>update({...rule,to,manual:true})}/>
          </>:<TextInput label="Билетов" controlProps={{inputMode:'numeric','aria-label':'Оплачено билетов'}} disabled={disabled}
            value={rule.count} onUpdate={count=>update({...rule,count})}/>}
          <TextInput label="Цена, ₽" controlProps={{inputMode:'decimal','aria-label':'Новая цена в рублях'}} disabled={disabled}
            value={rule.value} onUpdate={value=>update({...rule,value})}/>
        </div>}
        {error?<Text color="danger" variant="caption-2">{error}</Text>:hidden?
          <Text color="warning">Этот порог перекрыт правилом выше. Поставьте больший порог первым.</Text>:
          rule.type==='date'&&instant(rule.to)<=Date.now()?<Text color="warning">Этот период уже закончился.</Text>:null}
      </div>;
    })}
  </section>;
}

function SessionPrices({draft,batch,disabled,change}:{draft:Draft;batch:boolean;disabled:boolean;change:(next:Draft)=>void}){
  const {pricing,start,rules}=draft;
  const donor=pricing?.donorStart;
  const inherited=(rule:Rule):rule is Period=>rule.type==='date'&&!rule.manual;
  const hasPeriods=rules.some(list=>list.some(inherited));
  const removed=pricing?.prices.some((price,i)=>price.rules.length>rules[i].length);
  function shift(){
    if(!donor)return;
    const delta=start-donor;
    const adjust=(value:string)=>local(instant(value)+delta);
    change({...draft,shifted:true,rules:rules.map(list=>list.map(r=>inherited(r)?{...r,from:adjust(r.from),to:adjust(r.to)}:r))});
  }
  return <div className="publication-session">
    <Text variant="subheader-3">{batch&&draft.title+' · '}{when.format(start)}</Text>
    {!pricing?<Alert theme="danger" message={draft.issue||'Не удалось проверить тарифы. Обновите расписание.'}/>:<>
      {donor&&<Text color="secondary" variant="body-1">Тарифы сеанса {when.format(donor)}</Text>}
      {donor&&hasPeriods&&<div className="price-periods">
        <Text>{draft.shifted?'Периоды из Qtickets сдвинуты на разницу между сеансами.':'Пока сохранены даты из Qtickets. Введённые вручную даты останутся на месте.'}</Text>
        {!draft.shifted&&<Button size="s" disabled={disabled} onClick={shift}>Сдвинуть к новому сеансу</Button>}
      </div>}
      {pricing.prices.map((tariff,i)=><TariffRules key={i} tariff={tariff} rules={rules[i]} start={start} disabled={disabled}
        change={next=>change({...draft,rules:rules.map((list,j)=>i===j?next:list)})}/>)}
      {removed&&<Text color="warning">Удалённые правила не применятся к этому сеансу.</Text>}
      {pricing.prices.some((p,i)=>p.rules!==rules[i])&&<div><Button size="s" view="flat" disabled={disabled}
        onClick={()=>change({...draft,shifted:false,rules:pricing.prices.map(p=>p.rules)})}>Вернуть исходные правила</Button></div>}
    </>}
  </div>;
}

export function PublishDialog({entries,batch=false,busy,stale,close,publish}:Props){
  const heading=useId();
  const [approved,approve]=useState(false);
  const [drafts,setDrafts]=useState<Draft[]>(()=>entries.map(e=>({...e,rules:e.pricing?.prices.map(p=>p.rules)??[],shifted:false})));
  const invalid=!drafts.length||drafts.some(d=>!d.pricing||d.rules.some(list=>list.some(problem)));
  function submit(){
    if(!approved||busy||stale||invalid)return;
    const prices:Submissions=new Map();
    for(const {key,pricing,start,rules} of drafts){
      if(!pricing)return;
      if(!prices.has(key))prices.set(key,{token:pricing.token,shows:[]});
      prices.get(key)!.shows.push({start,rules:rules.map(list=>list.map(rule=>{
        if(rule.type!=='date')return rule;
        const {type,from,to,value}=rule;
        return {type,from,to,value};
      }))});
    }
    publish(prices);
  }
  return <Dialog open hasCloseButton={!busy} onOpenChange={open=>{if(!open&&!busy)close();}} aria-labelledby={heading} className="publication-dialog">
    <Dialog.Header id={heading} caption={batch?'Публикация сеансов':drafts[0]?.title}/>
    <Dialog.Body><div className="confirm">
      <Text color="secondary">Время по Томску. Укажите полную цену билета. Действует первое подходящее правило сверху, иначе — базовая цена.</Text>
      {drafts.map((draft,i)=><SessionPrices key={i} draft={draft} batch={batch} disabled={busy}
        change={next=>{approve(false);setDrafts(prev=>prev.map((d,j)=>i===j?next:d));}}/>)}
      {stale&&<Alert theme="warning" message="Расписание или тарифы изменились. Откройте публикацию заново."/>}
      <Checkbox checked={approved} onUpdate={approve} disabled={busy||invalid||stale}>
        {batch?'Одобряю публикацию перечисленных сеансов':'Одобряю публикацию этого сеанса'}
      </Checkbox>
    </div></Dialog.Body>
    <Dialog.Footer textButtonApply={batch?'Опубликовать все':'Опубликовать сеанс'} textButtonCancel="Отмена"
      loading={busy} propsButtonApply={{disabled:busy||invalid||stale||!approved}} propsButtonCancel={{disabled:busy}}
      onClickButtonCancel={close} onClickButtonApply={submit}/>
  </Dialog>;
}
