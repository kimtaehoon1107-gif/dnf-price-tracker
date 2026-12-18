// 실제 게시판에서 확인을 마친 날짜별 집계 파일을 기존 골드 시세 뒤에 추가한다.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { appendGoldBatch } from '../src/gold-quotes.ts';
const batchPath=process.argv[2];
assert(batchPath,'사용법: node scripts/update-gold-quotes.ts <확인된 일별 집계 JSON>');
const path='web/gold-data.json',batch=JSON.parse(readFileSync(batchPath,'utf8'));
const previous=JSON.parse(readFileSync(path,'utf8'));
const updated=appendGoldBatch(previous,batch);
const temporary=`${path}.${process.pid}.tmp`;
writeFileSync(temporary,JSON.stringify(updated,null,2)+'\n',{flag:'wx'});
renameSync(temporary,path);
console.log(`골드 판매글 ${batch.from}~${batch.through} 확인 · ${batch.days.length}일 추가 · ${updated.totalSamples}건 누적 표본`);
