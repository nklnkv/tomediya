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
const isBestTemplate=value=>['лучший','лучший стендап'].includes(normalizeTitle(value));
export function isSoloTemplate(template){
  return ['сольный концерт','сольный стендап','съёмка сольника'].includes(normalizeTitle(template));
}
export function formatPosterTimes(times=[]){
  return times.join(times.length===2?' и ':' · ');
}
export function startAt(row) {
  const d=/^(\d{2})\.(\d{2})\.(\d{4})$/.exec(row.date);
  const h=/^(\d{1,2}):(\d{2})(?::00)?$/.exec(row.time);
  if(!d || !h || +h[1]>23 || +h[2]>59) throw Error('Проверьте дату и время начала.');
  const local=Date.UTC(+d[3],+d[2]-1,+d[1],+h[1],+h[2]);
  if(new Date(local).getUTCMonth()!==+d[2]-1 || new Date(local).getUTCDate()!==+d[1]) throw Error('Несуществующая дата.');
  return local-7*3600000;
}
// Use the schedule's full history, including sessions no longer on the public bill.
export function previousLineupSession(row,rows){
  if(row.participants?.some(name=>name.trim())||
      ![row.name,row.template].some(value=>normalizeTitle(value)==='лучший стендап'))return;
  let before;
  try{before=startAt(row);}catch{return;}
  const group=row.separateKey||normalizeTitle(row.name);
  let latest,latestStart=-Infinity;
  for(const candidate of rows){
    if(candidate.row===row.row&&row.row!=null)continue;
    if((candidate.separateKey||normalizeTitle(candidate.name))!==group||
        (candidate.eventId&&row.eventId&&String(candidate.eventId)!==String(row.eventId))||
        !candidate.participants?.some(name=>name.trim()))continue;
    let start;
    try{start=startAt(candidate);}catch{continue;}
    if(start<before&&start>latestStart){latest=candidate;latestStart=start;}
  }
  return latest;
}
export function sessionPosterRow(row,rows){
  const source=previousLineupSession(row,rows);
  if(source)row={...row,participants:source.participants,photoSource:{name:source.name,separateKey:source.separateKey,date:source.date,time:source.time}};

  // The caption is shared by the event. Adapt only its standard first line for a duo.
  if(isBestTemplate(row.template)&&row.participants?.length===2&&row.caption)
    return {...row,caption:row.caption.replace(/^Три опытных комика(?=\r?\n|$)/,'Два опытных комика')};
  if(source)return row;

  if(!isSoloTemplate(row.template)||!row.date)return row;
  const clock=r=>/^([01]?\d|2[0-3]):[0-5]\d(?::00)?$/.test(r.time)?r.time.replace(/^(\d):/,'0$1:').slice(0,5):'';
  const sessions=rows.filter(r=>r.date===row.date&&(r.separateKey||'')===(row.separateKey||'')&&normalizeTitle(r.name)===normalizeTitle(row.name)&&isSoloTemplate(r.template)&&clock(r))
    .sort((a,b)=>clock(a).localeCompare(clock(b))||a.row-b.row);
  if(!sessions.length)return row;
  const participants=sessions.find(r=>r.participants?.length)?.participants||[];
  return {...row,participants,posterTimes:[...new Set(sessions.map(clock))],photoTimes:[...new Set(sessions.map(r=>r.time))]};
}
export function posterPhotoKeys(session,lineupKey){
  if(session.photoSource)return [sessionPhotoKey(session.photoSource,lineupKey),lineupKey];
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
export function portraitSlots(html=''){
  if(html.includes('data-portrait-slot="6"'))return 6;
  return usesFourPortraits(html)?4:undefined;
}
export function posterParticipants(names,template,slots){
  if(slots||(names.length===2&&isBestTemplate(template)))return names;
  const solo=isSoloTemplate(template);
  return !solo&&names.length===3?names:names.slice(0,1);
}
