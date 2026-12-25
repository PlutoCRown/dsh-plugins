/** Miloco-specific release behavior; generic archive/install checks are shared. */
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';

const [packed, sandbox] = process.argv.slice(2);
assert.ok(packed && sandbox);
for (const file of [
  'dist/webhook.js',
  'dist/session-target.js',
  'dist/automation.js',
  'dist/backend.js',
  'dist/records.js',
  'dist/device-view.js',
  'panel/build.mjs',
  'dist/server.js',
  'dist/server-process.js',
  'dist/server-data.js',
  'skills/miloco-devices/SKILL.md',
  'skills/miloco-event-history/SKILL.md',
  'skills/mihome-automation/SKILL.md',
])
  await access(join(packed, file));
const child = Bun.spawn(
  [
    'node',
    '--input-type=module',
    '-e',
    `import {DatabaseSync} from 'node:sqlite';import {join} from 'node:path';const db=new DatabaseSync('miloco.db');db.exec('CREATE TABLE kv (key TEXT,value TEXT)');db.prepare('INSERT INTO kv VALUES (?,?)').run('MIOT_TOKEN_INFO_KEY',JSON.stringify({access_token:'offline-fixture'}));db.close();const m=await import(${JSON.stringify(join(packed, 'dist/cloud.js'))});if(await m.accessToken(process.cwd())!=='offline-fixture')process.exit(1);const data=await import(${JSON.stringify(join(packed, 'dist/server-data.js'))});await data.backupDatabase(process.cwd(),join(process.cwd(),'account-backup'));const copy=new DatabaseSync(join(process.cwd(),'account-backup/miloco.db'),{readOnly:true});if(!copy.prepare('SELECT value FROM kv').get().value.includes('offline-fixture'))process.exit(1);copy.close();console.log('Native Node read-only OAuth access and account database snapshot verified')`,
  ],
  { cwd: sandbox, stdout: 'inherit', stderr: 'inherit' },
);
assert.equal(await child.exited, 0);
