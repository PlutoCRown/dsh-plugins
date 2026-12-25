/** Mount the built bundle in an isolated DSH home; never submit a model prompt. */
import { strict as assert } from 'node:assert';
import {
  mkdtemp,
  mkdir,
  symlink,
  writeFile,
  readFile,
  readdir,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';

const runtime = process.argv[2];
if (!runtime)
  throw new Error(
    'Usage: bun run scripts/verify-host.ts /path/to/dsh/runtime/node_modules',
  );
const root = resolve(import.meta.dir, '..');
const sandbox = await mkdtemp(join(tmpdir(), 'dsh-miloco-host-'));
let host: ReturnType<typeof Bun.spawn> | undefined;
let stopBackend = () => {};
try {
  const backendHome = join(sandbox, 'mock-backend');
  await mkdir(backendHome);
  let bound = false,
    exchanges = 0,
    starts = 0;
  const backend = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      assert.equal(
        request.headers.get('Authorization'),
        'Bearer fixture-backend-secret',
      );
      const path = new URL(request.url).pathname;
      if (path === '/api/miot/home')
        return Response.json({
          code: 0,
          data: {
            devices: [
              {
                name: 'Radar',
                room: 'Office',
                online: true,
                did: 'must-not-leak',
                spec: { secret: 'must-not-leak' },
              },
            ],
          },
        });
      if (path === '/api/tasks/summary')
        return Response.json({ code: 0, data: [] });
      if (path === '/api/rules/office/logs') {
        assert.equal(new URL(request.url).searchParams.get('limit'), '12');
        return Response.json({
          code: 0,
          data: { total_items: 0, rule_logs: [] },
        });
      }
      if (path === '/api/miot/status')
        return Response.json({
          code: 0,
          data: {
            is_bound: bound,
            auth_state: 'ok',
            user_info: { private: 'must-not-leak' },
          },
        });
      if (path === '/api/miot/bind') {
        starts++;
        return Response.json({
          code: 0,
          data: {
            oauth_url:
              'https://account.xiaomi.com/oauth2/authorize?state=isolated-state',
          },
        });
      }
      if (path === '/api/miot/authorize') {
        assert.deepEqual(await request.json(), {
          code: 'isolated-code',
          state: 'isolated-state',
        });
        exchanges++;
        bound = true;
        return Response.json({
          code: 0,
          data: { access_token: 'must-not-leak' },
        });
      }
      throw new Error('Unexpected mock backend request: ' + path);
    },
  });
  stopBackend = () => {
    backend.stop(true);
  };
  await writeFile(
    join(backendHome, 'config.json'),
    JSON.stringify({
      server: {
        url: `http://127.0.0.1:${backend.port}`,
        token: 'fixture-backend-secret',
      },
    }),
    { mode: 0o600 },
  );
  const profile = join(sandbox, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@plutocrown'), { recursive: true });
  await symlink(
    join(resolve(runtime), '@deepseek-ai'),
    join(profile, 'node_modules/@deepseek-ai'),
  );
  await symlink(root, join(profile, 'node_modules/@plutocrown/dsh-miloco'));
  await writeFile(
    join(profile, 'package.json'),
    JSON.stringify({
      name: 'isolated-miloco-verification',
      private: true,
      dependencies: { '@plutocrown/dsh-miloco': `link:${root}` },
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            '@plutocrown/dsh-miloco',
          ],
        },
      },
    }),
  );
  await writeFile(join(profile, 'cordis.yml'), '[]\n');
  // Inspect native per-agent tool resolution without a model turn or production-only API.
  const inspector = join(profile, 'capabilities.mjs');
  await writeFile(
    inspector,
    `export const inject = ['connection', 'sessionController', 'tools', 'systemPrompt', 'skills'];
export function apply(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({ path: '/api/miloco-verification/capabilities', methods: ['GET'], requestBody: 'buffered', async fetch(request) {
    const { agent, error } = await ctx.sessionController.resolveAgent(new URL(request.url).searchParams.get('sessionId'));
    if (error || !agent) return Response.json({ error: 'session unavailable' }, { status: 400 });
    const tools = (ctx.tools.getAll?.(agent) ?? ctx.tools.schemas(agent)).map(tool => tool.name);
    // PTC exposes the SDK bindings through run_code instead of native tools.
    if (tools.includes('run_code') && ctx.tools.getAll) {
      const { ToolStep } = await import('@deepseek-ai/dsh-tools/pipeline');
      const toolStep = ToolStep.capture(ctx.tools, agent);
      const { sections } = await ctx.systemPrompt.assemble({scope:agent,toolStep});
      const sdk = sections.find(section => section.name === 'tools:sdk')?.text ?? '';
      for (const name of ['miloco_cli','mihome_automation','skill'])
        if (sdk.includes(name+'(') || sdk.includes(name+':')) tools.push(name);
    }
    const history = await ctx.skills.get('miloco-event-history', { agent });
    return Response.json({ tools, historySkill:history?.content, status: agent.status, queued: agent.inbox.nextTurn.length,
      context: agent.inbox.nextStep.map(m => ({ kind: m.source.kind, authority: m.source.authority, text: m.content[0]?.text })) });
  } }));
}`,
  );
  await writeFile(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([
      {
        id: 'plutocrown-miloco',
        config: { home: join(sandbox, 'mock-backend') },
      },
      { insert: [{ id: 'miloco-verification', name: inspector }] },
    ]),
  );
  const cli = join(resolve(runtime), '@deepseek-ai/dsh/lib/bin.js');
  const env = { ...process.env, DSH_HOME: sandbox };
  const dump = Bun.spawn(['node', cli, '--profile', 'web', '--dump-config'], {
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [composed, diagnostic] = await Promise.all([
    new Response(dump.stdout).text(),
    new Response(dump.stderr).text(),
  ]);
  assert.equal(await dump.exited, 0, diagnostic);
  assert.ok(composed.includes('@plutocrown/dsh-miloco/tools'));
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
        'Isolated DSH exited before startup: ' +
          logs.replace(/\?token=\S+/g, '?token=[redacted]'),
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(token, 'Isolated DSH did not print a login token');
  const base = `http://127.0.0.1:${port}`;
  const login = await fetch(`${base}/?token=${token}`, { redirect: 'manual' });
  const cookie = login.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  assert.ok(cookie, 'Login cookie missing');
  const settings = await fetch(`${base}/api/plutocrown-miloco/settings`, {
    headers: { Cookie: cookie },
  });
  assert.equal(settings.status, 200, await settings.clone().text());
  const value = (await settings.json()) as {
    readOnly: boolean;
    home: string;
    pushToken?: string;
  };
  assert.equal(value.readOnly, true);
  assert.equal(value.home, join(sandbox, 'mock-backend'));
  assert.equal(value.pushToken, undefined);
  const headers = {
    Cookie: cookie,
    Origin: base,
    'Content-Type': 'application/json',
  };
  for (const path of ['devices', 'tasks', 'logs?rule=office&limit=12']) {
    const url = base + '/api/plutocrown-miloco/' + path;
    assert.notEqual((await fetch(url)).status, 200);
    assert.notEqual(
      (await fetch(url, { headers, method: 'POST', body: '{}' })).status,
      200,
    );
    const read = await fetch(url, { headers });
    assert.equal(read.status, 200, await read.clone().text());
    assert.doesNotMatch(
      await read.text(),
      /must-not-leak|fixture-backend-secret/,
    );
  }
  const serverApi = `${base}/api/plutocrown-miloco/server`;
  const serverStatus = await fetch(serverApi, { headers });
  assert.equal(serverStatus.status, 200);
  const serverView = (await serverStatus.json()) as {
    installed: boolean;
    running: boolean;
    policy: { mode: string };
  };
  assert.equal(serverView.installed, false);
  assert.equal(serverView.running, false);
  assert.equal(serverView.policy.mode, 'external');
  for (const rejectedHeaders of [
    { 'Content-Type': 'application/json' },
    { ...headers, Origin: 'https://untrusted.test' },
  ]) {
    const blocked = await fetch(serverApi + '/action', {
      method: 'POST',
      headers: rejectedHeaders,
      body: JSON.stringify({ action: 'install' }),
    });
    assert.notEqual(blocked.status, 200);
  }
  const unsupported = await fetch(serverApi, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: '--upload-pack=untrusted' }),
  });
  assert.equal(unsupported.status, 400);
  const forbidden = await fetch(serverApi + '/action', {
    method: 'POST',
    headers,
    body: JSON.stringify({ action: 'exec', command: 'untrusted' }),
  });
  assert.equal(forbidden.status, 400);
  const untouchedServer = (await fetch(serverApi, { headers }).then((value) =>
    value.json(),
  )) as {
    installed: boolean;
    busy: boolean;
    phase: string;
  };
  assert.equal(untouchedServer.installed, false);
  assert.equal(untouchedServer.busy, false);
  assert.equal(untouchedServer.phase, 'idle');
  for (const blockedHeaders of [
    { 'Content-Type': 'application/json' },
    { ...headers, Origin: 'https://untrusted.test' },
  ]) {
    const blocked = await fetch(`${base}/api/plutocrown-miloco/auth/start`, {
      method: 'POST',
      headers: blockedHeaders,
      body: '{}',
    });
    assert.notEqual(blocked.status, 200);
  }
  assert.equal(starts, 0, 'Rejected settings requests must never reach Miloco');
  const status = await fetch(`${base}/api/plutocrown-miloco/status`, {
    headers,
  });
  assert.equal(((await status.json()) as { bound: boolean }).bound, false);
  const start = await fetch(`${base}/api/plutocrown-miloco/auth/start`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(start.status, 200, await start.clone().text());
  const flow = (await start.json()) as { id: string; url: string };
  assert.equal(new URL(flow.url).hostname, 'account.xiaomi.com');
  const submission = JSON.stringify({
    flowId: flow.id,
    payload: Buffer.from(
      JSON.stringify({ code: 'isolated-code', state: 'isolated-state' }),
    ).toString('base64'),
  });
  const finish = await fetch(`${base}/api/plutocrown-miloco/auth/finish`, {
    method: 'POST',
    headers,
    body: submission,
  });
  assert.equal(finish.status, 200, await finish.clone().text());
  const authorized = (await finish.json()) as {
    authorized: boolean;
    bound: boolean;
  };
  assert.equal(authorized.authorized, true);
  assert.equal(authorized.bound, true);
  assert.doesNotMatch(
    JSON.stringify(authorized),
    /must-not-leak|fixture-backend-secret|isolated-code/,
  );
  const retry = await fetch(`${base}/api/plutocrown-miloco/auth/finish`, {
    method: 'POST',
    headers,
    body: submission,
  });
  assert.equal(retry.status, 400);
  assert.equal(exchanges, 1);
  async function rpc(method: string, args: unknown) {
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
    const envelope = (await response.json()) as {
      result?: { ok: boolean; value?: any; error?: unknown };
    };
    assert.equal(
      envelope.result?.ok,
      true,
      JSON.stringify(envelope.result?.error),
    );
    return envelope.result!.value;
  }
  const roster = await rpc('agentPresets/list', {});
  assert.ok(
    !roster.presets.some(
      (preset: { id: string }) => preset.id === 'plutocrown-miloco',
    ),
    'Miloco must not add a preset',
  );
  for (const preset of ['standard', 'ptc', 'minimal']) {
    const sessionId =
      preset === 'standard' ? 'isolated-miloco' : `isolated-${preset}`;
    await rpc('session/create', {
      request: { sessionId, cwd: sandbox, agentPreset: preset },
    });
    const catalog = await rpc('skills/list', { request: { sessionId } });
    for (const name of [
      'miloco-devices',
      'mihome-automation',
      'miloco-event-history',
    ]) {
      assert.ok(
        catalog.skills.some((skill: { name: string }) => skill.name === name),
        `${preset} must inherit ${name}`,
      );
    }
    const capabilities = await fetch(
      `${base}/api/miloco-verification/capabilities?sessionId=${sessionId}`,
      { headers },
    );
    assert.equal(capabilities.status, 200, await capabilities.clone().text());
    const { tools } = (await capabilities.json()) as { tools: string[] };
    for (const name of ['miloco_cli', 'mihome_automation', 'skill'])
      assert.ok(tools.includes(name), `${preset} must inherit ${name}`);
  }
  const defaultSession = await rpc('session/create', {
    request: { sessionId: 'isolated-default', cwd: sandbox },
  });
  assert.notEqual(defaultSession.agentPreset, 'plutocrown-miloco');
  const targetApi = `${base}/api/plutocrown-miloco/target`;
  const initialTarget = await fetch(targetApi, { headers });
  assert.deepEqual(await initialTarget.json(), {
    targetSession: '',
    pushEnabled: false,
  });
  for (const rejectedHeaders of [
    { 'Content-Type': 'application/json' },
    { ...headers, Origin: 'https://untrusted.test' },
  ]) {
    const blocked = await fetch(targetApi, {
      method: 'POST',
      headers: rejectedHeaders,
      body: JSON.stringify({ sessionId: 'isolated-miloco' }),
    });
    assert.notEqual(blocked.status, 200);
  }
  const missingTarget = await fetch(targetApi, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'missing-session' }),
  });
  assert.equal(missingTarget.status, 400);
  const chosenTarget = await fetch(targetApi, {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'isolated-miloco' }),
  });
  assert.equal(chosenTarget.status, 200, await chosenTarget.clone().text());
  assert.deepEqual(await chosenTarget.json(), {
    targetSession: 'isolated-miloco',
    pushEnabled: false,
  });
  const eventMappings = [
    { key: 'door.open', template: '{{room}} {{device}}', mode: 'steer' },
    { key: 'sensor', template: '{{value}}', mode: 'context-only' },
  ];
  const mapped = await fetch(`${base}/api/plutocrown-miloco/settings`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ eventMappings }),
  });
  assert.equal(mapped.status, 200);
  const policy = await fetch(`${base}/api/plutocrown-miloco/settings`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ readOnly: false }),
  });
  assert.equal(policy.status, 200);
  const staleSettings = await fetch(`${base}/api/plutocrown-miloco/settings`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ targetSession: 'missing-session' }),
  });
  assert.equal(staleSettings.status, 400);
  const persisted = JSON.parse(
    await readFile(
      join(profile, 'data/plutocrown-miloco/settings.json'),
      'utf8',
    ),
  );
  assert.deepEqual(persisted.eventMappings, eventMappings);
  assert.equal(persisted.targetSession, 'isolated-miloco');
  assert.equal(persisted.readOnly, false);
  assert.equal(persisted.pushEnabled, false);
  const retiredSetup = await fetch(`${base}/api/plutocrown-miloco/adapter`, {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.notEqual(retiredSetup.status, 200);
  const unauthenticated = await fetch(`${base}/api/plutocrown-miloco/settings`);
  assert.notEqual(unauthenticated.status, 200);
  const webhook = await fetch(`${base}/plutocrown-miloco/webhook`, {
    method: 'POST',
    body: '{}',
  });
  assert.equal(webhook.status, 503);
  const enabled = await fetch(`${base}/api/plutocrown-miloco/settings`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ pushEnabled: true }),
  });
  assert.equal(enabled.status, 200);
  const configured = await fetch(`${base}/api/plutocrown-miloco/webhook`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ webhookUrl: base + '/plutocrown-miloco/webhook' }),
  });
  assert.equal(configured.status, 200);
  const saved = JSON.parse(
    await readFile(join(backendHome, 'config.json'), 'utf8'),
  );
  assert.equal(saved.agent.platform, '');
  assert.equal(saved.server.token, 'fixture-backend-secret');
  for (const authorization of ['', 'Bearer invalid', saved.agent.auth_bearer]) {
    const rejected = await fetch(saved.agent.webhook_url, {
      method: 'POST',
      headers: { Authorization: authorization },
      body: JSON.stringify({ action: 'get_trace' }),
    });
    assert.equal(rejected.status, 401);
  }
  const retiredEvent = await fetch(saved.agent.webhook_url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + saved.agent.auth_bearer,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ id: 'miloco-retired', text: 'fixture' }),
  });
  assert.equal(retiredEvent.status, 400);
  for (let attempt = 0; attempt < 2; attempt++) {
    const injected = await fetch(saved.agent.webhook_url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + saved.agent.auth_bearer,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        action: 'agent',
        payload: {
          idempotencyKey: 'context-probe',
          message: JSON.stringify({ eventKey: 'sensor', value: 'offline' }),
        },
      }),
    });
    assert.deepEqual(await injected.json(), {
      code: 0,
      message: '',
      data: { runId: 'miloco-context-probe', status: 'ok' },
    });
  }
  const probe = await fetch(
    base + '/api/miloco-verification/capabilities?sessionId=isolated-miloco',
    { headers },
  );
  const {
    status: agentStatus,
    queued,
    context,
    historySkill,
  } = await probe.json();
  assert.equal(agentStatus, 'idle');
  assert.equal(queued, 0);
  assert.deepEqual(context, [
    { kind: 'miloco-event', authority: 'data_only', text: 'offline' },
  ]);
  const historyDir = join(profile, 'data/plutocrown-miloco/event-history');
  assert.ok(historySkill.includes(historyDir));
  const historyFiles = (await readdir(historyDir)).filter((name) =>
    name.endsWith('.jsonl'),
  );
  const observations = (
    await Promise.all(
      historyFiles.map((file) => readFile(join(historyDir, file), 'utf8')),
    )
  )
    .join('')
    .trim()
    .split('\n');
  assert.equal(observations.length, 1);
  assert.equal(JSON.parse(observations[0]).message, 'offline');
  const trace = await fetch(saved.agent.webhook_url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + saved.agent.auth_bearer,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      action: 'get_trace',
      payload: { runId: 'offline-fixture' },
    }),
  });
  assert.deepEqual(await trace.json(), {
    code: 0,
    message: '',
    data: { status: 'unavailable' },
  });
  host.kill('SIGTERM');
  await host.exited;
  await drained;
  console.log(
    'Native DSH host-wide tools/skills across Standard/PTC/Minimal, default session creation, authorization, protected main-session selection, persisted policy and idle context-only webhook verified; mock backend only, no model/device calls',
  );
} finally {
  if (host && host.exitCode === null) {
    host.kill('SIGKILL');
    await host.exited;
  }
  stopBackend();
  await rm(sandbox, { recursive: true, force: true });
}
