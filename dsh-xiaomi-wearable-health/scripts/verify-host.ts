/** Load the independent bundle in a temporary real DSH; no external account/model/device calls. */
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
const runtime = process.argv[2];
if (!runtime)
  throw new Error(
    'Usage: bun run scripts/verify-host.ts /path/to/dsh/runtime/node_modules',
  );
const root = resolve(import.meta.dir, '..'),
  sandbox = await mkdtemp(join(tmpdir(), 'dsh-wearable-host-'));
let host: ReturnType<typeof Bun.spawn> | undefined;
try {
  const profile = join(sandbox, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@plutocrown'), { recursive: true });
  await symlink(
    join(resolve(runtime), '@deepseek-ai'),
    join(profile, 'node_modules/@deepseek-ai'),
  );
  await symlink(
    root,
    join(profile, 'node_modules/@plutocrown/dsh-xiaomi-wearable-health'),
  );
  await writeFile(
    join(profile, 'package.json'),
    JSON.stringify({
      name: 'isolated-wearable-verification',
      private: true,
      dependencies: {
        '@plutocrown/dsh-xiaomi-wearable-health': `link:${root}`,
      },
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            '@plutocrown/dsh-xiaomi-wearable-health',
          ],
        },
      },
    }),
  );
  await writeFile(join(profile, 'cordis.yml'), '[]\n');
  const inspector = join(sandbox, 'inspect.mjs');
  await writeFile(
    inspector,
    `export const inject = ['connection', 'sessionController', 'tools'];
export function apply(ctx) { ctx.effect(() => ctx.connection.fetch.register({path:'/api/wearable-verification/capabilities',methods:['GET'],requestBody:'buffered',async fetch(request){
const {agent,error}=await ctx.sessionController.resolveAgent(new URL(request.url).searchParams.get('sessionId'));
if(error||!agent)return Response.json({error:'missing session'},{status:400});
return Response.json({tools:ctx.tools.schemas(agent).map(tool=>tool.name)});
}})); }
`,
  );
  await writeFile(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([
      { insert: [{ id: 'wearable-verification', name: inspector }] },
    ]),
  );
  const guard = join(sandbox, 'network-guard.mjs');
  await writeFile(
    guard,
    `const original=globalThis.fetch;globalThis.fetch=async function(input,init){const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new Error('External network disabled in wearable verification');return original(input,init);};\n`,
  );
  const portServer = createServer();
  await new Promise<void>((resolve) =>
    portServer.listen(0, '127.0.0.1', resolve),
  );
  const port = (portServer.address() as { port: number }).port;
  await new Promise<void>((resolve) => portServer.close(() => resolve()));
  const cli = join(resolve(runtime), '@deepseek-ai/dsh/lib/bin.js');
  host = Bun.spawn(
    [
      'node',
      '--import',
      guard,
      cli,
      '--profile',
      'web',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--no-open',
    ],
    {
      env: { ...process.env, DSH_HOME: sandbox, DSH_TELEMETRY_DISABLED: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  let logs = '';
  const drain = async (stream: ReadableStream<Uint8Array>) => {
    for await (const value of stream) logs += new TextDecoder().decode(value);
  };
  const drained = Promise.all([
    drain(host.stdout as ReadableStream<Uint8Array>),
    drain(host.stderr as ReadableStream<Uint8Array>),
  ]);
  let token = '';
  for (let n = 0; n < 200; n++) {
    token = logs.match(/\?token=([a-zA-Z0-9_.~-]+)/)?.[1] ?? '';
    if (token) break;
    if (host.exitCode !== null)
      throw new Error(
        'Temporary DSH exited: ' +
          logs.replace(/\?token=\S+/g, '?token=[redacted]'),
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(token, 'Temporary DSH token missing');
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/?token=${token}`, { redirect: 'manual' });
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  assert.ok(cookie);
  const headers = {
      Cookie: cookie,
      Origin: base,
      'Content-Type': 'application/json',
    },
    api = base + '/api/plutocrown-xiaomi-wearable-health/';
  const status = await fetch(api + 'status', { headers });
  assert.equal(status.status, 200, await status.clone().text());
  const view = (await status.json()) as {
    bound: boolean;
    login: { phase: string };
  };
  assert.equal(view.bound, false);
  assert.equal(view.login.phase, 'idle');
  assert.notEqual((await fetch(api + 'status')).status, 200);
  const blocked = await fetch(api + 'login', {
    method: 'POST',
    headers: { ...headers, Origin: 'https://untrusted.test' },
    body: '{}',
  });
  assert.notEqual(blocked.status, 200);
  const query = await fetch(api + 'query', {
    method: 'POST',
    headers,
    body: JSON.stringify({ command: 'status' }),
  });
  assert.equal(query.status, 200);
  assert.equal(((await query.json()) as { bound: boolean }).bound, false);
  const sleep = await fetch(api + 'query', {
    method: 'POST',
    headers,
    body: JSON.stringify({ command: 'sleep' }),
  });
  assert.equal(
    ((await sleep.json()) as { status: string }).status,
    'not_bound',
  );
  async function rpc(method: string, args: unknown): Promise<any> {
    const response = await fetch(`${base}/api/${method}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        type: 'client-request',
        rpcId: randomUUID(),
        method,
        payload: { args },
      }),
    });
    const result = (await response.json()) as {
      result?: { ok: boolean; value: unknown; error?: unknown };
    };
    assert.equal(result.result?.ok, true, JSON.stringify(result.result?.error));
    return result.result!.value;
  }
  for (const preset of ['standard', 'minimal']) {
    const sessionId = `wearable-${preset}`;
    await rpc('session/create', {
      request: { sessionId, cwd: sandbox, agentPreset: preset },
    });
    const skills = await rpc('skills/list', { request: { sessionId } });
    assert.ok(
      skills.skills.some(
        (skill: { name: string }) => skill.name === 'wearable-health',
      ),
    );
    const capabilities = await fetch(
      `${base}/api/wearable-verification/capabilities?sessionId=${sessionId}`,
      { headers },
    );
    assert.equal(capabilities.status, 200);
    assert.ok(
      ((await capabilities.json()) as { tools: string[] }).tools.includes(
        'wearable_health',
      ),
    );
  }
  const settings = await fetch(api + 'settings', {
    method: 'POST',
    headers,
    body: JSON.stringify({ region: 'cn', timezone: 'Asia/Shanghai' }),
  });
  assert.equal(settings.status, 200);
  const disconnect = await fetch(api + 'disconnect', {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(disconnect.status, 200);
  host.kill('SIGTERM');
  await host.exited;
  await drained;
  console.log(
    'Native DSH: independent bundle, settings, read-only API, inherited tool/Skill and disposal verified; external network disabled',
  );
} finally {
  if (host && host.exitCode === null) {
    host.kill('SIGKILL');
    await host.exited;
  }
  await rm(sandbox, { recursive: true, force: true });
}
