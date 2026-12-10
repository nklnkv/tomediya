import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {renderVariant} from './render-posters.mjs';
import {frameSoloTicketPhoto} from './solo-ticket-crop.mjs';

test('solo Qtickets strip follows an off-centre portrait in the existing Figma frame', async () => {
  const subject = {left:113, top:81, input:await sharp({
    create:{width:30, height:24, channels:3, background:'#e8b99a'}
  }).png().toBuffer()};
  const photo = await sharp({create:{width:256, height:256, channels:3, background:'#181819'}})
    .composite([subject]).png().toBuffer();
  const event = {name:'Комик', date:'10.12.2026', time:'19:00'};
  const html = await renderVariant('сольный концерт','qtickets',event,null);
  const framed = await frameSoloTicketPhoto(html,photo);
  const offset = Number(framed.match(/#image0_4506_2383" transform="matrix\([^)]* (-?[\d.]+)\)"/)[1]);
  const top = -offset * 122 / 592 * 256;
  assert.ok(top <= subject.top && top + 122 / 592 * 256 >= subject.top + 24);
  const brightShirt = await sharp({create:{width:256, height:256, channels:3, background:'#181819'}})
    .composite([{...subject, top:159}]).png().toBuffer();
  assert.equal(await frameSoloTicketPhoto(html, brightShirt), html);
  for (const format of ['post','story']) {
    const other = await renderVariant('сольный концерт', format, event, null);
    assert.equal(await frameSoloTicketPhoto(other, photo), other);
  }
});
