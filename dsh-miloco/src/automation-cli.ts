/** Optional command-line compatibility entry; the DSH plugin calls the TypeScript implementation directly. */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runAutomation, type AutomationArgs } from './automation.js';
const [command = '', ...rest] = process.argv.slice(2);
const args: AutomationArgs = { command };
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--dry-run') args.dry_run = true;
  else if (rest[i] === '--scene-id') args.scene_id = rest[++i];
  else if (rest[i] === '--lamp-did') args.lamp_did = rest[++i];
  else throw new Error('不支持此参数，请使用 list、catalog 或 ensure-lamp-condition --scene-id ID --lamp-did DID [--dry-run]。');
}
if (!['list', 'catalog', 'ensure-lamp-condition'].includes(command) || command === 'ensure-lamp-condition' && (!args.scene_id || !args.lamp_did)) throw new Error('自动化命令或目标无效。');
const home = process.env.MILOCO_HOME ?? join(homedir(), '.miloco'), directory = process.env.DSH_MILOCO_DATA ?? join(home, 'dsh-miloco');
const result = await runAutomation(home, directory, args, AbortSignal.timeout(175_000));
console.log(JSON.stringify(result, null, 2));
if (!['ok', 'verified', 'dry_run'].includes((result as { status: string }).status)) process.exitCode = 1;
