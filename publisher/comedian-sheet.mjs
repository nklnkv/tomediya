import {driveAccessToken} from './drive.mjs';
import {googleHeaders,sheetId} from './sources.mjs';
import {normalizeName} from './model.mjs';

export async function ensureSheetComedian(name){
  const headers=process.env.GOOGLE_APPLICATION_CREDENTIALS
    ?await googleHeaders():{Authorization:'Bearer '+await driveAccessToken()};
  const column="'Настройки и помощь'!G";
  const url=range=>'https://sheets.googleapis.com/v4/spreadsheets/'+sheetId+'/values/'+encodeURIComponent(column+range);
  const read=await fetch(url('1:G1000'),{headers,signal:AbortSignal.timeout(20000)});
  if(!read.ok)throw Error('Не удалось прочитать справочник Google Sheets (HTTP '+read.status+').');
  const {values=[]}=await read.json();
  if(values[0]?.[0]!=='Участники Figma')throw Error('Проверьте заголовок справочника участников на листе «Настройки и помощь».');
  const key=value=>normalizeName(String(value).normalize('NFC'));
  if(values.slice(1).some(([value])=>value&&key(value)===key(name)))return;
  const row=values.length+1;
  if(row>1000)throw Error('Справочник участников заполнен. Расширьте диапазон списка в таблице.');
  const write=await fetch(url(row)+'?valueInputOption=RAW',{
    method:'PUT',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify({values:[[name]]}),signal:AbortSignal.timeout(20000)
  });
  if(!write.ok)throw Error('Не удалось записать имя в Google Sheets (HTTP '+write.status+').');
}
