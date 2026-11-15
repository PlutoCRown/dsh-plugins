/** Miloco-specific release behavior; generic archive/install checks are shared. */
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';

const [packed, sandbox] = process.argv.slice(2);
assert.ok(packed && sandbox);
for (const file of ['dist/webhook.js', 'dist/session-target.js', 'dist/automation.js', 'dist/backend.js', 'skills/miloco-devices/SKILL.md', 'skills/mihome-automation/SKILL.md']) await access(join(packed, file));
const child = Bun.spawn(['node', '--input-type=module', '-e', `import {DatabaseSync} from 'node:sqlite';const db=new DatabaseSync('miloco.db');db.exec('CREATE TABLE kv (key TEXT,value TEXT)');db.prepare('INSERT INTO kv VALUES (?,?)').run('MIOT_TOKEN_INFO_KEY',JSON.stringify({access_token:'offline-fixture'}));db.close();const m=await import(${JSON.stringify(join(packed, 'dist/cloud.js'))});if(await m.accessToken(process.cwd())!=='offline-fixture')process.exit(1);console.log('Native Node read-only OAuth database access verified')`], { cwd: sandbox, stdout: 'inherit', stderr: 'inherit' });
assert.equal(await child.exited, 0);
