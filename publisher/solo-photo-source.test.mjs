import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {soloPhotoSource} from './solo-photo-source.mjs';

test('the solo OpenAI input keeps the Figma position across different portrait exports', async () => {
  // For frame 4536:3486 the eye line in the reference is near (1024, 950).
  // Mark that point in a clipped variant, an unbounded inner export, and a raw photo.
  const cases = [
    {width:308, height:300, x:154, y:46},
    {width:484, height:326, x:237, y:53},
    {width:273, height:410, x:134, y:48, hash:'072f9b2529b5f199ed39723d05751c425cd51cb0'},
  ];
  for (const {width,height,x,y,hash} of cases) {
    const marker = Buffer.from(`<svg width="${width}" height="${height}"><circle cx="${x}" cy="${y}" r="5" fill="#ff0000"/></svg>`);
    const src = 'data:image/png;base64,' + (await sharp(marker).png().toBuffer()).toString('base64');
    const svg = soloPhotoSource({name:'Сеня Митин',width,height,src,hash});
    const {data, info} = await sharp(Buffer.from(svg)).resize(256,256).removeAlpha().raw().toBuffer({resolveWithObject:true});
    let sumX=0, sumY=0, count=0;
    for (let i=0; i<data.length; i+=info.channels) {
      if (data[i]<180 || data[i+1]>40) continue;
      const pixel=i/info.channels;
      sumX+=pixel%info.width;
      sumY+=Math.floor(pixel/info.width);
      count++;
    }
    assert.ok(count && Math.abs(sumX/count-128)<4 && Math.abs(sumY/count-119)<4,
      `Unexpected landmark in ${width} × ${height} source at ${sumX/count}, ${sumY/count}`);
  }
});
