import {execFile} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {bindHtml,capture,documentHtml} from './html-posters.mjs';
import {posterPixels} from './poster-pixels.mjs';

const run=promisify(execFile);
const logo=fileURLToPath(new URL('./bundled/weekly-logo.mp4',import.meta.url));
const [width,postHeight]=posterPixels.post;
const [,storyHeight]=posterPixels.story;
const paper='#f0eee3';

// Figma 4798:2428. Render the two lines once, using the same font as the posters.
const caption=`<style>
  body{background:${paper};color:#181819;text-align:center;text-transform:uppercase;white-space:nowrap}
  .label{width:100%;font-family:Martian;font-variation-settings:"wdth" 200}
  .title{top:16px;font-weight:1000;font-size:56px;line-height:48px}
  .range{top:85px;font-weight:700;font-size:32px;line-height:36px}
</style>
<div class="label title">Анонс</div>
<div class="label range" data-field="date"></div>`;

async function encode(date,browser){
  const size=[width,128];
  const png=await capture(browser,documentHtml(bindHtml(caption,{date}),...size),size,1);
  const dir=await mkdtemp(join(tmpdir(),'tomediya-week-'));
  try{
    await writeFile(join(dir,'caption.png'),png);
    // The lossless 320×304 loop has 10 px above the mark. On the post the mark
    // starts at y=454 and the title at y=800. Keep the whole group centered in stories.
    const color='scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
    const graph=[
      `[0:v]format=rgb24,pad=${width}:468:(ow-iw)/2:0:${paper}[background]`,
      '[background][1:v]overlay=0:340:format=rgb,split[post][story]',
      `[post]pad=${width}:${postHeight}:0:444:${paper},${color}[p]`,
      `[story]pad=${width}:${storyHeight}:0:${444+(storyHeight-postHeight)/2}:${paper},${color}[s]`
    ].join(';');
    // Encode the identical first and final frames of the 240-frame loop as keyframes.
    const output=(stream,file)=>['-map',stream,'-c:v','libx264','-threads','1','-preset','veryfast','-tune','animation',
      '-qp','12','-g','239','-sc_threshold','0','-color_primaries','bt709','-colorspace','bt709','-color_trc','bt709',
      '-movflags','+faststart',file];
    await run(process.env.POSTER_FFMPEG_PATH||'ffmpeg',[
      '-nostdin','-v','error','-filter_complex_threads','1','-threads','1','-i',logo,'-i','caption.png',
      '-filter_complex',graph,...output('[p]','post.mp4'),...output('[s]','story.mp4')
    ],{cwd:dir,timeout:120000,windowsHide:true});
    return {post:await readFile(join(dir,'post.mp4')),story:await readFile(join(dir,'story.mp4'))};
  }catch(error){
    if(error.code==='ENOENT'&&error.syscall?.startsWith('spawn'))throw Error('Для видеоанонса установите FFmpeg или задайте POSTER_FFMPEG_PATH.');
    throw Error('Не удалось собрать видеоанонс недели.',{cause:error});
  }finally{await rm(dir,{recursive:true,force:true});}
}

// Re-downloading after a poster edit only needs new PNGs. Keep one date range in memory.
let last;
export async function weeklyAnnouncement(date,browser){
  if(last?.date===date)return last.video;
  const video=encode(date,browser);
  last={date,video};
  try{return await video;}
  catch(error){if(last?.video===video)last=undefined;throw error;}
}
