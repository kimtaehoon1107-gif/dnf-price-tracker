import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const sql=readFileSync('sql/archive-scheduler.sql','utf8');
const workflow=readFileSync('.github/workflows/archive-research.yml','utf8');
assert.match(sql,/jobname\s*=\s*'dnf-pages-dispatch'\s+AND active/);
assert.match(sql,/vault\.secrets WHERE name = 'gh_dispatch_token'/);
assert.equal([...sql.matchAll(/cron\.schedule\(/g)].length,1);
assert.match(sql,/cron\.schedule\('dnf-archive-dispatch', '37 2 \* \* \*'/);
assert.match(sql,/actions\/workflows\/archive-research\.yml\/dispatches/);
assert.match(sql,/body := '\{"ref":"main"\}'::jsonb/);
assert.match(workflow,/^  workflow_dispatch:/m);
assert.doesNotMatch(workflow,/^  schedule:/m,'B와 GitHub가 정기 보관을 중복 호출하면 안 됩니다.');
assert.match(workflow,/group: archive-research-publisher/);
assert.match(workflow,/cancel-in-progress: false/);
assert.match(workflow,/scripts\/prune-archive\.ts --apply/);
console.log('archive-scheduler: B-only guard, single dispatch, existing verified retention workflow passed');
