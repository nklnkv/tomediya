import {zipSync} from 'fflate';
import {sessionPosterRow} from '../sheet-values.mjs';
import {groupKey} from './model.mjs';
import {posterForRow} from './live-posters.mjs';
import {launchRenderer} from './html-posters.mjs';
import {weeklyAnnouncement} from './weekly-announcement.mjs';

const dayMs=86400000;
const calendar=new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',day:'numeric',month:'long'});
function announcementDates(start,end){
  const first=new Date(start),last=new Date(end);
  if(start===end)return calendar.format(first);
  const from=first.getUTCMonth()===last.getUTCMonth()?first.getUTCDate():calendar.format(first);
  return from+' — '+calendar.format(last);
}

export async function weekAssets(monday,rows,{launch=launchRenderer,render=posterForRow,renderAnnouncement=weeklyAnnouncement}={}){
  const first=new Date(monday);
  if(!Number.isSafeInteger(monday)||first.getUTCDay()!==1||monday%dayMs!==0)throw Error('Выберите неделю расписания.');
  const days=new Map();
  for(let i=0;i<7;i++){
    const iso=new Date(monday+i*dayMs).toISOString().slice(0,10);
    days.set(iso.split('-').reverse().join('.'),iso);
  }
  const sessions=rows.filter(r=>days.has(r.date)).sort((a,b)=>days.get(a.date).localeCompare(days.get(b.date))||a.time.localeCompare(b.time));
  if(!sessions.length)throw Error('На этой неделе нет сеансов.');
  const files={},soloDays=new Set();
  const browser=await launch();
  try{
    for(const session of sessions){
      const row=sessionPosterRow(session,rows);
      if(row.posterTimes){
        const key=JSON.stringify([groupKey(row),row.date]);
        if(soloDays.has(key))continue;
        soloDays.add(key);
      }
      const title=row.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').slice(0,80).trim();
      const name=days.get(row.date)+'_'+(row.posterTimes||[row.time]).join('_').replace(/:/g,'-')+'_'+title+'_'+row.row+'.png';
      try{
        for(const [format,dir] of [['post','posts'],['story','stories']])
          files[dir+'/'+name]=await render(row,{format},true,browser);
      }catch(e){throw Error(row.name+' · '+row.date+' '+row.time+' — '+e.message);}
    }
    const label=announcementDates(days.get(sessions[0].date),days.get(sessions.at(-1).date));
    const {post,story}=await renderAnnouncement(label,browser);
    const dates=[...days.keys()],stamp=d=>d.slice(0,2)+d.slice(3,5);
    const bytes=zipSync({'posts/00_Анонс.mp4':post,'stories/00_Анонс.mp4':story,...files},{level:0});
    return {filename:'tmd_assets_'+stamp(dates[0])+'-'+stamp(dates[6])+'.zip',bytes};
  }finally{await browser.close();}
}
