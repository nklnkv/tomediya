import test from 'node:test';
import assert from 'node:assert/strict';
import {preview} from './model.mjs';
import {pricePreview,pricesByStart} from './price-modifiers.mjs';
import {planAddition} from './add-shows.mjs';
import {publishOne} from './publish.mjs';

const rows=['12.12.2099','14.12.2099'].map((date,i)=>({
  row:i+2,name:'Тест',date,time:'20:00',scheme:'Рассадка',front:'1200',other:'800',bar:'600',venue:'Клуб',
  address:'Адрес',poster:'https://example.test/cover',description:'Анонс',city:'Томск',currency:'RUB',
  payment:'ИП Николаенков А.В.',age:'18+',gateway:'Все билеты',fee:'10%'
}));
const dateRule={type:'date',value:'600',from:'2099-12-01T01:00:00',to:'2099-12-08T22:30:45'};
const saleRule={type:'sales_count',value:'745.50',count:'25'};
const remoteDate={type:'date',value:'600',active_from:'2099-11-30T21:00:00+03:00',active_to:'2099-12-08T18:30:45+03:00',sales_count_value:''};
const remoteSale={type:'sales_count',value:'745.50',active_from:'',active_to:'',sales_count_value:'25'};
const donor={
  id:5,event_id:7,is_active:1,start_date:'2099-12-10T18:00:00+03:00',
  prices:[
    {id:24,default_price:800,color_theme:2,modifiers:[remoteDate,remoteSale]},
    {id:25,default_price:500,color_theme:6,modifiers:null}
  ],
  scheme_properties:{zones:{BAR:{price_id:'25'},TABLES:{price_id:24}},seats:{a:{price_id:'24'}}}
};
const event={id:7,name:'Тест',shows:[donor]};
function setup(existing=true){
  const events=existing?[event]:[];
  const [group]=preview(rows,events);
  const pricing=pricePreview(group,events[0]);
  const shows=group.shows.map(s=>({start:s.start,rules:pricing.prices.map(p=>structuredClone(p.rules))}));
  const input={key:group.key,revision:group.revision,approveRows:true,pricing:{token:pricing.token,shows}};
  const current=structuredClone(donor),sent=[],saved=[];
  const request=async path=>{
    if(path.startsWith('shows?')){
      const {id,event_id,is_active,start_date}=current;
      return {data:[{id,event_id,is_active,start_date},{id:4,event_id,is_active:0,start_date}],paging:{total:2}};
    }
    assert.ok(path.startsWith('shows/5?'));
    return {data:current};
  };
  const io={
    sheet:async()=>({rows}),events:async()=>events,history:async()=>({}),save:async h=>saved.push(structuredClone(h)),
    planAddition:(group,pricing)=>planAddition(group,pricing,request),
    appendShows:async(id,plan)=>{
      assert.equal(id,7);
      sent.push(plan.shows);
      return [...plan.old,...plan.shows.slice(plan.old.length).map((s,i)=>({...s,id:i+100}))];
    },
    poster:async()=>'poster',writeIds:async()=>{},
    create:async data=>{
      sent.push(data.shows);
      return {data:{id:98,url:'https://example.test',shows:data.shows.map((s,i)=>({...s,id:i+100}))}};
    }
  };
  return {group,pricing,input,current,io,sent,saved};
}

test('ближайший сеанс даёт время и правила в Томске, без данных для публикации предпросмотр не падает',()=>{
  const {group,pricing}=setup();
  assert.equal(pricing.donorStart,Date.parse(donor.start_date));
  assert.deepEqual(pricing.prices,[{name:'Столики',base:800,rules:[dateRule,saleRule]},{name:'Бар',base:500,rules:[]}]);
  assert.equal(pricePreview(group),undefined);
  assert.equal(pricePreview(group,{...event,shows:[{...donor,prices:[]}]}),undefined);
  assert.equal(pricePreview({...group,shows:[]},event),undefined);
  assert.equal(pricePreview({...group,issues:['Проверьте сеанс.']},event),undefined);
  const unknown=structuredClone(event);
  unknown.shows[0].prices[0].modifiers=[{type:'promo'},{type:'date',value:'20',active_from:'bad'},null];
  assert.deepEqual(pricePreview(group,unknown).prices[0].rules.map(r=>r.type),['unsupported','unsupported','unsupported']);
  unknown.shows[0].prices[0].modifiers=[{...remoteDate,extra_condition:1},{...remoteSale,active_to:remoteDate.active_to}];
  assert.ok(pricePreview(group,unknown).prices[0].rules.every(rule=>rule.type==='unsupported'));
  unknown.shows[0].prices[0].modifiers={1:remoteSale,0:remoteDate};
  assert.deepEqual(pricePreview(group,unknown).prices[0].rules,[dateRule,saleRule]);
});

test('правила закреплены за датой и тарифом, порядок сохраняется, старые сеансы передаются только по ID',async()=>{
  const {input,io,sent}=setup();
  const [first,second]=input.pricing.shows;
  second.rules=[[],[{...saleRule,value:'745,50'},{...dateRule,from:'2099-12-01T01:00'}]];
  input.pricing.shows=[second,first];
  await publishOne(input,io);
  const [old,disabled,a,b]=sent[0];
  assert.deepEqual([old,disabled],[{id:5},{id:4}]);
  assert.deepEqual(a.prices,[{default_price:800,color_theme:2,modifiers:[remoteDate,remoteSale]},{default_price:500,color_theme:6}]);
  assert.deepEqual(b.prices,[{default_price:800,color_theme:2},{default_price:500,color_theme:6,modifiers:[remoteSale,remoteDate]}]);
  assert.deepEqual(a.scheme_properties,{zones:{BAR:{price_id:'#1'},TABLES:{price_id:'#0'}},seats:{a:{price_id:'#0'}}});
});

test('после явного удаления правил для одной даты покупателям доступны базовые цены только на новую дату',async()=>{
  const {input,io,sent}=setup();
  const selected=input.pricing.shows[1];
  selected.rules=[[],[]];
  input.pricing.shows=[selected];
  await publishOne({...input,row:3},io);
  assert.equal(sent[0].length,3);
  assert.equal(Date.parse(sent[0][2].start_date),selected.start);
  assert.deepEqual(sent[0][2].prices,[{default_price:800,color_theme:2},{default_price:500,color_theme:6}]);
});

test('опубликованное мероприятие требует проверить модификаторы, старый клиент без правил работает',async()=>{
  const {input,io,sent,saved,current}=setup();
  delete input.pricing;
  await assert.rejects(publishOne(input,io),/модификаторы/);
  assert.deepEqual([sent,saved],[[],[]]);
  current.prices[0].modifiers=[];
  await publishOne(input,io);
  assert.equal(sent.length,1);
});

test('изменение сеанса, цены, цветов, состава, схемы или приоритета правил блокирует отправку до записи истории',async()=>{
  for(const change of [
    d=>d.start_date='2099-12-10T19:00:00+03:00',d=>d.id++,d=>d.prices[0].default_price++,
    d=>d.prices[0].color_theme++,d=>d.prices[0].id=34,d=>d.prices.reverse(),
    d=>d.scheme_properties.zones.BAR.price_id='24',d=>d.prices[0].modifiers.reverse(),
    d=>d.prices[0].modifiers[0].value='555',d=>d.prices[0].modifiers=[]
  ]){
    const {input,io,current,sent,saved}=setup();
    change(current);
    await assert.rejects(publishOne(input,io),/изменил/);
    assert.deepEqual([sent,saved],[[],[]]);
  }
});

test('новое мероприятие использует тарифы расписания с отдельными правилами по датам',async()=>{
  const {input,io,pricing,sent}=setup(false);
  assert.deepEqual(pricing.prices.map(p=>[p.name,p.base]),[['Первый ряд',1200],['Второй ряд',800],['Бар',600]]);
  input.pricing.shows[0].rules[1]=[saleRule];
  input.pricing.shows[1].rules[2]=[dateRule];
  await publishOne(input,io);
  assert.deepEqual(sent[0][0].prices[1],{default_price:800,color_theme:2,modifiers:[remoteSale]});
  assert.deepEqual(sent[0][1].prices[2],{default_price:600,color_theme:3,modifiers:[remoteDate]});
  assert.equal(sent[0][1].scheme_properties.zones.TABLES.rows[1].price_id,'#0');
});

test('клиент не может пропустить или подменить дату, тариф или базовую цену',async()=>{
  for(const change of [
    p=>p.token='stale',p=>p.shows.pop(),p=>p.shows[0].start=p.shows[1].start,
    p=>p.shows[0].start++,p=>p.shows[0].rules.pop(),p=>p.shows[0].rules.push([]),
    p=>p.shows[0].rules[0]={},p=>p.shows[0].prices=[],p=>p.shows[0].rules[0]=[{...saleRule,price_id:2}]
  ]){
    const {input,io,sent,saved}=setup(false);
    change(input.pricing);
    await assert.rejects(publishOne(input,io));
    assert.deepEqual([sent,saved],[[],[]]);
  }
});

test('некорректные даты, суммы, счётчики и неизвестные правила не уходят в Qtickets',()=>{
  const {input,group}=setup(false);
  for(const rule of [
    {...dateRule,from:'2099-02-29T15:00'}, {...dateRule,from:'2099-12-10T22:05'},
    {...dateRule,to:dateRule.from}, {...dateRule,from:'2099-12-01T22:15Z'},
    {...saleRule,count:'-1'}, {...saleRule,count:'0'}, {...saleRule,count:'1.1'}, {...saleRule,count:2},
    {...saleRule,value:'-20'}, {...saleRule,value:'10.333'}, {...saleRule,value:1000},
    {type:'unsupported',kind:'promo'}, {...saleRule,type:'promo'}, null
  ]){
    input.pricing.shows[0].rules[0]=[rule];
    assert.throws(()=>pricesByStart(group,input.pricing));
  }
});
