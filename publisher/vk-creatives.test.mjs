import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {bannerBody,creativeRequest,creativeId} from './vk-creatives.mjs';

const square={name:'Друзья',title:'Вечер стендапа в Томске',text:'Встречаемся в Томедии. 18+',
  urlId:101,iconId:102,imageId:103};
const invalid={name:'TypeError',message:'invalid_creative'};
const picture=(width,height,format)=>sharp({create:{width,height,channels:3,background:'#704670'}})
  .toFormat(format).toBuffer();

test('VK: регистрация только публичных адресов клуба и сохранение UTM',async()=>{
  for(const path of ['','#events','#important-section','?utm_source=vk&utm_content={{banner_id}}#dates',
    'events/273297-1022077?utm_source=vk&utm_campaign=томск']){
    const url='https://tomediya.ru/'+path;
    const r=await creativeRequest({op:'url',url});
    assert.deepEqual(r,{method:'POST',path:'v2/urls.json',body:{url:new URL(url).href}});
  }
  for(const url of ['http://tomediya.ru','https://panel.stage.tomediya.ru','https://tomediya.ru.example.org',
    'https://tomediya.ru@example.org','https://user@tomediya.ru/','https://tomediya.ru:8080/',
    'https://tomediya.ru/redirect','https://tomediya.ru/events/12-34?token=test',
    'https://tomediya.ru/#x','https://tomediya.ru/?utm_source=vk&utm_source=second',
    'https://tomediya.ru/?utm_medium=%00','https://tomediya.ru/?utm_campaign=https://example.org']){
    await assert.rejects(creativeRequest({op:'url',url}),invalid);
  }
  await assert.rejects(creativeRequest({op:'url',url:'https://tomediya.ru',path:'override'}),invalid);
});

test('VK: JPEG и PNG передаются файлом по размеру роли без метаданных',async()=>{
  for(const [role,w,h,format] of [['icon',256,256,'png'],['photo',600,600,'jpeg'],
    ['landscape',1080,607,'jpeg'],['portrait',607,1080,'jpeg']]){
    const bytes=await picture(w,h,format);
    const image=(await sharp(bytes).withMetadata().toBuffer()).toString('base64');
    const req=await creativeRequest({op:'image',role,image});
    assert.equal(req.method,'POST');
    assert.equal(req.path,'v2/content/static.json');
    assert.ok(req.body instanceof FormData);
    assert.deepEqual([...req.body.keys()],['file']);
    const file=req.body.get('file');
    assert.equal(file.type,'image/'+format);
    const meta=await sharp(Buffer.from(await file.arrayBuffer())).metadata();
    assert.deepEqual([meta.width,meta.height,meta.format,meta.exif],[w,h,format,undefined]);
  }
});

test('VK: отказ на повреждённые или неподходящие изображения без раскрытия содержимого',async()=>{
  const jpeg=await picture(256,256,'jpeg');
  const valid={op:'image',role:'icon',image:jpeg.toString('base64')};
  for(const override of [{role:'photo'},{role:'__proto__'},{filename:'arbitrary.jpg'},
    {image:valid.image+'\n'},{image:jpeg.subarray(0,200).toString('base64')},
    {image:'a'.repeat(3*1024*1024)},{image:(await picture(256,256,'webp')).toString('base64')},
    {image:Buffer.from('<svg></svg>').toString('base64')}]){
    await assert.rejects(creativeRequest({...valid,...override}),invalid);
  }
});

test('VK: вложенное объявление остановлено, роли фотографий заданы, запуск и произвольные поля исключены',async()=>{
  const a=bannerBody(square);
  assert.deepEqual(a,{name:square.name,status:'blocked',urls:{primary:{id:101}},
    content:{icon_256x256:{id:102},image_600x600:{id:103}},
    textblocks:{title_40_vkads:{text:square.title},text_90:{text:square.text},cta_sites_full:{text:'visitSite'}}});
  const {imageId,...rest}=square;
  assert.deepEqual(bannerBody({...rest,landscapeId:103,portraitId:104}).content,
    {icon_256x256:{id:102},image_1080x607:{id:103},image_607x1080:{id:104}});
  for(const bad of [{...rest,landscapeId:103},{...square,portraitId:104},{...square,status:'active'},
    {...square,moderation_status:'pending'},{...square,imageId:square.iconId},{...square,urlId:-1},
    {...square,text:'а'.repeat(91)},{...square,title:'б'.repeat(41)},{...square,name:' '},
    {...square,title:'не\nтак'},{...square,urls:{}},null])assert.throws(()=>bannerBody(bad),invalid);
  await assert.rejects(creativeRequest({op:'banner',...square}),invalid);
});

test('VK: замена текста и заголовка не меняет фото, адрес и не включает показы',async()=>{
  const change={op:'copy',banner:119,title:square.title,text:square.text};
  const r=await creativeRequest(change);
  assert.deepEqual(r,{method:'POST',path:'v2/banners/119.json',
    body:{status:'blocked',textblocks:bannerBody(square).textblocks}});
  for(const extra of [{banner:0},{banner:'123'},{title:' '},{text:null},{status:'active'},{method:'DELETE'}])
    await assert.rejects(creativeRequest({...change,...extra}),invalid);
});

test('VK: ответ о загрузке требует однозначного ID, подтверждения по одному HTTP-коду нет',()=>{
  assert.equal(creativeId('image',{id:'3425'}),3425);
  assert.equal(creativeId('url',{id:54}),54);
  for(const bad of [null,{},[],{id:-1},{id:'00'},{id:'1e2'},{id:' 23'},{id:'1.0'},
    {id:2**53},{id:'9007199254740993'},{id:50,error:{code:'bad_value'}},{id:81,errors:['refused']}])
    assert.throws(()=>creativeId('image',bad),invalid);
  assert.throws(()=>creativeId('arbitrary',{id:9}),invalid);
});
