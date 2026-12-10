import test from 'node:test';
import assert from 'node:assert/strict';
import ical from 'node-ical';
import {recordsInPeriod} from './calendar-ical.mjs';

test('iCal uses original instance IDs for moved shows and applies exclusions and cancellations',()=>{
  const feed=['BEGIN:VCALENDAR','VERSION:2.0',
    'BEGIN:VEVENT','UID:series@google.com','SUMMARY:Стендап','DTSTART;TZID=Asia/Tomsk:20261201T200000',
    'RRULE:FREQ=DAILY;COUNT=8','EXDATE;TZID=Asia/Tomsk:20261203T200000','END:VEVENT',
    'BEGIN:VEVENT','UID:series@google.com','RECURRENCE-ID;TZID=Asia/Tomsk:20261201T200000',
    'DTSTART;TZID=Asia/Tomsk:20261202T230000','SUMMARY:Перенос','END:VEVENT',
    'BEGIN:VEVENT','UID:series@google.com','RECURRENCE-ID;TZID=Asia/Tomsk:20261204T200000',
    'DTSTART;TZID=Asia/Tomsk:20261204T200000','STATUS:CANCELLED','END:VEVENT',
    'BEGIN:VEVENT','UID:all@google.com','DTSTART;VALUE=DATE:20261204','SUMMARY:Без времени','END:VEVENT','END:VCALENDAR'];
  const records=recordsInPeriod(ical.sync.parseICS(feed.join('\r\n')),{start:Date.parse('2026-12-01T17:00:00Z'),
    end:Date.parse('2026-12-04T17:00:00Z'),from:'2026-12-02',to:'2026-12-04'});
  assert.deepEqual(records.map(r=>[r.id,r.summary,r.start]),[
    ['series_20261202T130000Z','Стендап',{dateTime:'2026-12-02T13:00:00.000Z'}],
    ['series_20261201T130000Z','Перенос',{dateTime:'2026-12-02T16:00:00.000Z'}],
    ['all','Без времени',{date:'2026-12-04'}]
  ]);
});
