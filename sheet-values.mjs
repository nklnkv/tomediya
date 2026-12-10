export const sheetId='1ANC4dKDhp54TGWedo4X9DPqndIMTdce4lHjjRuhIKWc';
export async function sheetValues(range='A:AZ'){
  const url=new URL('https://docs.google.com/spreadsheets/d/'+sheetId+'/gviz/tq');
  url.search=new URLSearchParams({gid:'1070221868',headers:'1',range,tqx:'out:json',_t:String(Date.now())}).toString();
  const response=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(18000)});
  if(!response.ok)throw Error('Не удалось прочитать «Афишу» по ссылке. Google вернул HTTP '+response.status+'.');
  const body=await response.text();
  const match=/^\s*(?:\/\*O_o\*\/\s*)?google\.visualization\.Query\.setResponse\(([\s\S]*)\);?\s*$/.exec(body);
  if(!match)throw Error('Google не вернул таблицу. Проверьте доступ на чтение по ссылке.');
  const {status,table}=JSON.parse(match[1]);
  if(status!=='ok'||!Array.isArray(table?.cols)||!Array.isArray(table?.rows))throw Error('Google не предоставил данные листа «Афиша».');
  const headers=table.cols.map(column=>column.label);
  const values=table.rows.map(row=>row.c.map(cell=>cell?.f??cell?.v??''));
  return [headers,...values];
}
export function participantColumns(headers){
  return Array.from({length:8},(_,i)=>headers.indexOf('Участник '+(i+1)));
}
export function sessionPhotoKey({name,date,time,separateKey},lineupKey){
  return JSON.stringify([separateKey||name.trim().normalize('NFC').replace(/\s+/g,' ').toLocaleLowerCase('ru'),date.trim(),time.trim(),lineupKey]);
}
const normalizeTitle=value=>String(value??'').trim().normalize('NFC').replace(/\s+/g,' ').toLocaleLowerCase('ru');
export function isSoloTemplate(template){
  return ['сольный концерт','сольный стендап','съёмка сольника'].includes(normalizeTitle(template));
}
export function formatPosterTimes(times=[]){
  return times.join(times.length===2?' и ':' · ');
}
export function soloPosterRow(row,rows){
  if(!isSoloTemplate(row.template)||!row.date)return row;
  const clock=r=>/^([01]?\d|2[0-3]):[0-5]\d(?::00)?$/.test(r.time)?r.time.replace(/^(\d):/,'0$1:').slice(0,5):'';
  const sessions=rows.filter(r=>r.date===row.date&&(r.separateKey||'')===(row.separateKey||'')&&normalizeTitle(r.name)===normalizeTitle(row.name)&&isSoloTemplate(r.template)&&clock(r))
    .sort((a,b)=>clock(a).localeCompare(clock(b))||a.row-b.row);
  if(!sessions.length)return row;
  const participants=sessions.find(r=>r.participants?.length)?.participants||[];
  return {...row,participants,posterTimes:[...new Set(sessions.map(clock))],photoTimes:[...new Set(sessions.map(r=>r.time))]};
}
export function posterPhotoKeys(session,lineupKey){
  if(session.groupPhoto)return [JSON.stringify(['group-four',sessionPhotoKey(session,lineupKey)])];
  if(!session.photoTimes?.length)return [sessionPhotoKey(session,lineupKey),lineupKey];
  return [sessionPhotoKey({...session,time:'solo-day'},lineupKey),
    ...session.photoTimes.map(time=>sessionPhotoKey({...session,time},lineupKey)),lineupKey];
}
export function participantsFromRow(row,columns){
  return columns.map(i=>String(row[i]??'').trim()).filter(Boolean);
}
export function usesGroupPhoto(html=''){return html.includes('data-photo-composition="group-four"');}
export function usesFourPortraits(html=''){return usesGroupPhoto(html)||html.includes('data-portrait-slot="4"');}
export function posterParticipants(names,template,four=false){
  if(four)return names;
  const solo=isSoloTemplate(template);
  return !solo&&names.length===3?names:names.slice(0,1);
}
