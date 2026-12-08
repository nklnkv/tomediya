import {readFile} from 'node:fs/promises';
import {sheetValues} from '../sheet-values.mjs';
import {importSchedule} from './schedule-db.mjs';
const values=process.argv[2]?JSON.parse(await readFile(process.argv[2],'utf8')):await sheetValues();
console.log('Импортировано сеансов:',importSchedule(values));
