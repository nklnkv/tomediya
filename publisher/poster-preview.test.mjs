import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rename,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {documentHtml} from './html-posters.mjs';
import {photoVersion,previewFont,previewHtml,previewWebp} from './poster-preview.mjs';

test('онлайн-превью выносит только точные копии шрифта и сохраняет остальные встроенные шрифты',async()=>{
  const font='data:font/ttf;base64,'+previewFont.bytes.toString('base64');
  const other=font+'AAAA';
  const offline=documentHtml('<style>@font-face{src:url('+font+')}@font-face{src:url('+other+')}</style>',200,200);
  const live=await previewHtml(offline);
  assert.equal(live.split('/MartianGrotesk.ttf?v='+previewFont.version).length-1,2);
  assert.ok(live.includes(other));
  assert.ok(live.includes("font-src 'self' data:"));
  assert.ok(offline.includes('font-src data:'));
  assert.ok(!offline.includes('/MartianGrotesk.ttf'));
});

test('форматы делят один WebP, при обновлении PNG меняется адрес и маленькое фото не растягивается',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'poster-preview-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const name='a'.repeat(64),file=join(dir,name+'.png');
  const png=(width,height)=>sharp({create:{width,height,channels:4,background:'#34567880'}}).png();
  await png(800,1600).toFile(file);
  const original=await readFile(file);
  const version=await photoVersion(file);
  const url='/preview-photo/'+name+'.webp?v='+version;
  assert.equal(await previewHtml('{{PHOTO}} {{PHOTO}}',file),url+' '+url);
  const [first,second]=await Promise.all([previewWebp(file,version),previewWebp(file,version)]);
  assert.equal(first,second);
  assert.equal(await previewWebp(file,version),first);
  const info=await sharp(first).metadata();
  assert.deepEqual([info.format,info.width,info.height,info.hasAlpha],['webp',640,1280,true]);
  assert.deepEqual(await readFile(file),original);
  await png(128,64).toFile(file+'.tmp');
  await rename(file+'.tmp',file);
  const next=await photoVersion(file);
  assert.notEqual(next,version);
  assert.notEqual(await previewHtml('{{PHOTO}}',file),url);
  const small=await sharp(await previewWebp(file,next)).metadata();
  assert.deepEqual([small.format,small.width,small.height],['webp',128,64]);
});
