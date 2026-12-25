/** Exercise the package in a real temporary DSH host, without model/device calls. */
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
const runtime = process.argv[2];
if (!runtime)
  throw new Error(
    'Usage: bun run scripts/verify-host.ts /path/to/dsh/runtime/node_modules',
  );
const root = resolve(import.meta.dir, '..'),
  sandbox = await mkdtemp(join(tmpdir(), 'dsh-gateway-host-'));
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
    join(profile, 'node_modules/@plutocrown/dsh-xiaomi-gateway'),
  );
  await writeFile(
    join(profile, 'package.json'),
    JSON.stringify({
      name: 'isolated-gateway-verification',
      private: true,
      dependencies: { '@plutocrown/dsh-xiaomi-gateway': `link:${root}` },
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            '@plutocrown/dsh-xiaomi-gateway',
          ],
        },
      },
    }),
  );
  await writeFile(join(profile, 'cordis.yml'), '[]\n');
  const inspector = join(profile, 'capabilities.mjs');
  await writeFile(
    inspector,
    `export const inject = ['connection', 'sessionController', 'tools','systemPrompt'];
export function apply(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({ path: '/api/gateway-verification/capabilities', methods: ['GET'], requestBody: 'buffered', async fetch(request) {
    const { agent, error } = await ctx.sessionController.resolveAgent(new URL(request.url).searchParams.get('sessionId'));
    if (error || !agent) return Response.json({ error: 'session unavailable' }, { status: 400 });
    const tools = (ctx.tools.getAll?.(agent) ?? ctx.tools.schemas(agent)).map(tool=>tool.name);
    if(tools.includes('run_code') && ctx.tools.getAll) {
      const { ToolStep } = await import('@deepseek-ai/dsh-tools/pipeline');
      const toolStep = ToolStep.capture(ctx.tools,agent);
      const {sections}=await ctx.systemPrompt.assemble({scope:agent,toolStep});
      const sdk=sections.find(s=>s.name==='tools:sdk')?.text??'';
      for(const name of ['xiaomi_gateway','xiaomi_gateway_automation','skill']) if(sdk.includes(name+'(')||sdk.includes(name+':'))tools.push(name);
    }
    return Response.json({tools});
  } }));
}`,
  );
  await writeFile(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([
      { insert: [{ id: 'gateway-verification', name: inspector }] },
    ]),
  );
  const cli = join(resolve(runtime), '@deepseek-ai/dsh/lib/bin.js'),
    env = { ...process.env, DSH_HOME: sandbox };
  const portServer = createServer();
  await new Promise<void>((resolve) =>
    portServer.listen(0, '127.0.0.1', resolve),
  );
  const port = (portServer.address() as { port: number }).port;
  await new Promise<void>((resolve) => portServer.close(() => resolve()));
  host = Bun.spawn(
    [
      'node',
      cli,
      '--profile',
      'web',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--no-open',
    ],
    { env, stdout: 'pipe', stderr: 'pipe' },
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
  for (let n = 0; n < 100; n++) {
    token = logs.match(/\?token=([a-zA-Z0-9_.~-]+)/)?.[1] ?? '';
    if (token) break;
    if (host.exitCode !== null)
      throw new Error(
        'Isolated DSH exited: ' +
          logs.replace(/\?token=\S+/g, '?token=[redacted]'),
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(token, 'DSH startup token missing');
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
  };
  const api = base + '/api/plutocrown-xiaomi-gateway/';
  const settings = await fetch(api + 'settings', { headers });
  assert.equal(settings.status, 200, await settings.clone().text());
  assert.equal(
    ((await settings.json()) as { autoLogin: boolean }).autoLogin,
    false,
  );
  const denied = await fetch(api + 'settings');
  assert.notEqual(denied.status, 200);
  const update = await fetch(api + 'settings', {
    method: 'POST',
    headers,
    body: JSON.stringify({ autoLogin: false, gatewayDid: '123' }),
  });
  assert.equal(update.status, 200);
  const agentStatus = await fetch(api + 'agent/status', { headers });
  assert.deepEqual(
    z
      .object({
        enabled: z.boolean(),
        connected: z.boolean(),
        readOnly: z.boolean(),
      })
      .parse(await agentStatus.json()),
    { enabled: false, connected: false, readOnly: true },
  );
  const connectAgent = await fetch(api + 'agent/connect', {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(
    connectAgent.status,
    400,
    'disabled Agent access must fail locally',
  );
  async function rpc(method: string, args: unknown): Promise<unknown> {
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
    const envelope = z
      .object({
        result: z.object({
          ok: z.boolean(),
          value: z.unknown(),
          error: z.unknown().optional(),
        }),
      })
      .parse(await response.json());
    assert.equal(
      envelope.result.ok,
      true,
      JSON.stringify(envelope.result.error),
    );
    return envelope.result.value;
  }
  for (const preset of ['standard', 'ptc', 'minimal']) {
    const sessionId = `gateway-${preset}`;
    await rpc('session/create', {
      request: { sessionId, cwd: sandbox, agentPreset: preset },
    });
    const catalog = z
      .object({ skills: z.array(z.object({ name: z.string() })) })
      .parse(await rpc('skills/list', { request: { sessionId } }));
    assert.ok(
      catalog.skills.some((skill) => skill.name === 'xiaomi-gateway'),
      `${preset} inherits gateway Skill`,
    );
    assert.ok(
      catalog.skills.some(
        (skill) => skill.name === 'xiaomi-gateway-automation',
      ),
    );
    const capabilities = await fetch(
      `${base}/api/gateway-verification/capabilities?sessionId=${sessionId}`,
      { headers },
    );
    assert.equal(capabilities.status, 200, await capabilities.clone().text());
    const { tools } = z
      .object({ tools: z.array(z.string()) })
      .parse(await capabilities.json());
    assert.ok(
      tools.includes('xiaomi_gateway'),
      `${preset} inherits gateway tool`,
    );
    assert.ok(tools.includes('xiaomi_gateway_automation'));
    assert.ok(tools.includes('skill'), `${preset} inherits Skill loader`);
  }
  const status = await fetch(api + 'status', { headers });
  assert.equal(
    ((await status.json()) as { authorized: boolean }).authorized,
    false,
  );
  const session = await fetch(api + 'session', {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(session.status, 200, await session.clone().text());
  const view = (await session.json()) as { url: string; token: string };
  assert.notEqual(new URL(view.url).origin, base);
  assert.ok(!view.url.includes(view.token));
  const activate = await fetch(new URL('activate', view.url), {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + view.token,
      Origin: new URL(view.url).origin,
    },
  });
  assert.equal(activate.status, 200);
  const viewCookie = activate.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const passcode = await fetch(new URL('passcode', view.url), {
    method: 'POST',
    headers: {
      Cookie: viewCookie,
      Origin: new URL(view.url).origin,
      'X-DSH-Gateway': '1',
    },
  });
  assert.deepEqual(await passcode.json(), { manual: true });
  host.kill('SIGTERM');
  await host.exited;
  await drained;
  console.log(
    'Native DSH Host tools/skills across Standard/PTC/Minimal, authenticated settings, isolated iframe capability and disabled Agent access/automatic login verified; no model/account/device requests',
  );
} finally {
  if (host && host.exitCode === null) {
    host.kill('SIGKILL');
    await host.exited;
  }
  await rm(sandbox, { recursive: true, force: true });
}
