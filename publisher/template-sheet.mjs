import {driveAccessToken} from './drive.mjs';
import {googleHeaders,sheetId} from './sources.mjs';
import {normalizeName} from './model.mjs';

function columnName(index){
  let name='';
  for(let n=index+1;n;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;
  return name;
}

export async function renameSheetTemplate(oldName,newName){
  const headers=process.env.GOOGLE_APPLICATION_CREDENTIALS?await googleHeaders():{Authorization:'Bearer '+await driveAccessToken()};
  const base='https://sheets.googleapis.com/v4/spreadsheets/'+sheetId;
  async function request(path,body){
    const response=await fetch(base+path,{method:body?'POST':'GET',headers:{...headers,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(30000)});
    const result=await response.json();
    if(!response.ok)throw Error('Google Таблицы: '+(result.error?.message||response.status));
    return result;
  }
  const values=range=>request('/values/'+encodeURIComponent(range));
  const header=(await values("'Афиша'!1:1")).values?.[0]||[];
  const column=header.findIndex(v=>v.trim()==='Шаблон афиши');
  if(column<0)throw Error('На листе «Афиша» нет столбца «Шаблон афиши».');
  const letter=columnName(column);
  const range="'Афиша'!"+letter+'2:'+letter;
  const grid=await request('?'+new URLSearchParams({ranges:range,fields:'sheets(properties(sheetId,title),data(startRow,rowData(values(userEnteredValue,dataValidation))))'}));
  const sheet=grid.sheets[0],sheetKey=sheet.properties.sheetId;
  const updates=[],rules=[],references=new Set();
  for(const block of sheet.data||[]){
    for(const [offset,row] of (block.rowData||[]).entries()){
      const cell=row.values?.[0],rowIndex=(block.startRow||0)+offset;
      const cellRange={sheetId:sheetKey,startRowIndex:rowIndex,endRowIndex:rowIndex+1,startColumnIndex:column,endColumnIndex:column+1};
      const value=cell?.userEnteredValue?.stringValue;
      if(value&&normalizeName(value)===normalizeName(oldName)){
        updates.push({updateCells:{range:cellRange,rows:[{values:[{userEnteredValue:{stringValue:newName}}]}],fields:'userEnteredValue'}});
      }
      const rule=cell?.dataValidation;
      if(rule?.condition?.type==='ONE_OF_RANGE')references.add(rule.condition.values[0].userEnteredValue.replace(/^=/,''));
      if(rule?.condition?.type==='ONE_OF_LIST'){
        let changed=false;
        for(const v of rule.condition.values){
          if(normalizeName(v.userEnteredValue)===normalizeName(oldName)){v.userEnteredValue=newName;changed=true;}
        }
        if(changed)rules.push({setDataValidation:{range:cellRange,rule}});
      }
    }
  }
  // Resolve named ranges and A1 references through Sheets, including quoted sheet names.
  for(const reference of references){
    const local=/^\$?[A-Z]{1,3}(?:\$?\d+|:\$?[A-Z]{1,3}\$?\d*)(?::\$?[A-Z]{1,3}\$?\d*)?$/i.test(reference);
    const resolved=await values(local?"'Афиша'!"+reference:reference);
    const match=/^(.+)!\$?([A-Z]+)\$?(\d+)(?::.*)?$/.exec(resolved.range);
    if(!match)throw Error('Не удалось определить диапазон вариантов: '+reference);
    const metadata=await request('?'+new URLSearchParams({ranges:resolved.range,fields:'sheets(properties(sheetId))'}));
    const id=metadata.sheets[0].properties.sheetId;
    const col=[...match[2]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1;
    for(const [i,row] of (resolved.values||[]).entries())for(const [j,value] of row.entries()){
      if(normalizeName(String(value))!==normalizeName(oldName))continue;
      const startRow=Number(match[3])-1+i;
      const position={sheetId:id,startRowIndex:startRow,endRowIndex:startRow+1,startColumnIndex:col+j,endColumnIndex:col+j+1};
      rules.push({findReplace:{range:position,find:String(value),replacement:newName,matchEntireCell:true,includeFormulas:false}});
    }
  }
  const requests=[...rules,...updates];
  if(requests.length)await request(':batchUpdate',{requests});
}
