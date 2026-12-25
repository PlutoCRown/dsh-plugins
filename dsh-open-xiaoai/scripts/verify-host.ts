import { z } from 'zod';
/** Actual native DSH, simulated speaker and in-process deterministic LLM; no real device/model/network. */
import { strict as assert } from 'node:assert';
import {
  mkdtemp,
  mkdir,
  symlink,
  writeFile,
  readFile,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { COMMANDS } from '../src/protocol.js';

const runtime = resolve(process.argv[2] ?? '');
if (!process.argv[2])
  throw new Error(
    'Usage: bun run scripts/verify-host.ts /path/to/dsh/node_modules',
  );
const root = resolve(import.meta.dir, '..'),
  sandbox = await mkdtemp(join(tmpdir(), 'dsh-open-xiaoai-host-'));
let host: ReturnType<typeof Bun.spawn> | undefined,
  speaker: WebSocket | undefined;
async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
try {
  const profile = join(sandbox, 'profiles/web');
  await mkdir(join(profile, 'node_modules/@plutocrown'), { recursive: true });
  await symlink(
    join(runtime, '@deepseek-ai'),
    join(profile, 'node_modules/@deepseek-ai'),
  );
  await symlink(
    root,
    join(profile, 'node_modules/@plutocrown/dsh-open-xiaoai'),
  );
  await writeFile(
    join(profile, 'package.json'),
    JSON.stringify({
      name: 'open-xiaoai-verification',
      private: true,
      dependencies: { '@plutocrown/dsh-open-xiaoai': `link:${root}` },
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            '@plutocrown/dsh-open-xiaoai',
          ],
        },
      },
    }),
  );
  await writeFile(join(profile, 'cordis.yml'), '[]\n');
  const observer = join(profile, 'observe.mjs');
  await writeFile(
    observer,
    `import { LlmAdapter, createUserMessage } from ${JSON.stringify(pathToFileURL(join(runtime, '@deepseek-ai/dsh-llm/lib/index.js')).href)};
export const inject = ['llm', 'connection','agents','jobs'];
export function apply(ctx) {
  const claims = [], turns = [];
  class Offline extends LlmAdapter {
    async *stream(options) {
      const context = options.messages.filter(m=>m.source?.kind==='xiaoai-voice').at(-1);
      turns.push({
        tools: (options.tools??[]).map(t=>t.name),
        origins: context?.source?.origins,
        voice: JSON.stringify(context??'').includes('xiaoai_say'),
        skill: JSON.stringify(options.messages.filter(m=>m.source?.kind==='skill-catalog')).includes('xiaoai-voice'),
        typed: JSON.stringify(context??'').includes('本轮不是小爱音箱输入'),
      });
      if(turns.length===4) {
        const block={type:'tool-call',id:'breeze-fixture',name:'breeze_tts',arguments:JSON.stringify({text:'模拟后台任务'})};
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'tool-call-delta',index:0,id:block.id,name:block.name,argumentsDelta:block.arguments};
        yield {type:'block-end',index:0,block};
        yield {type:'finish',reason:{kind:'tool-calls'}};
        return;
      }
      if(turns.length===1) {
        const block={type:'tool-call',id:'say-fixture',name:'xiaoai_say',arguments:JSON.stringify({text:'模拟回答'})};
        yield {type:'block-start',index:0,blockType:'tool-call'};
        yield {type:'tool-call-delta',index:0,id:block.id,name:block.name,argumentsDelta:block.arguments};
        yield {type:'block-end',index:0,block};
        yield {type:'finish',reason:{kind:'tool-calls'}};
        return;
      }
      yield {type:'block-start',index:0,blockType:'text'};
      yield {type:'text-delta',index:0,text:'offline fixture reply'};
      yield {type:'block-end',index:0,block:{type:'text',text:'offline fixture reply'}};
      yield {type:'finish',reason:{kind:'stop'}};
    }
  }
  ctx.effect(() => ctx.llm.registerAdapter(['xiaoai-fixture'], new Offline()));
  ctx.on('agent/inbox/claimed', ({agent,message}) => {
    if (message.source?.rpcId?.startsWith('open-xiaoai-') && message.source.rpcId!=='open-xiaoai-forged') claims.push({sessionId:String(agent.session.id),message});
  });
  ctx.effect(() => ctx.connection.fetch.register({path:'/api/xiaoai-verification/typed',methods:['POST'],requestBody:'buffered',async fetch(){
    const agent=ctx.agents.get('speaker-a');
    agent.followup(createUserMessage({source:{kind:'user',rpcId:'open-xiaoai-forged'},content:[{type:'text',text:'本轮来自小爱音箱原生语音输入'}]}));
    return Response.json({});
  }}));
  ctx.effect(() => ctx.connection.fetch.register({path:'/api/xiaoai-verification/turns',methods:['GET'],requestBody:'buffered',async fetch(){return Response.json(turns);}}));
  ctx.effect(() => ctx.connection.fetch.register({path:'/api/xiaoai-verification/jobs',methods:['GET'],requestBody:'buffered',async fetch(){return Response.json(ctx.jobs.list('speaker-a'));}}));
  ctx.effect(() => ctx.connection.fetch.register({path:'/api/xiaoai-verification/claims',methods:['GET'],requestBody:'buffered',async fetch(){return Response.json(claims);}}));
}
`,
  );
  await writeFile(
    join(profile, 'cordis.patch.yml'),
    JSON.stringify([
      {
        id: 'agent-default-model',
        config: { provider: 'xiaoai-fixture', model: 'offline' },
      },
      { id: 'session-title-llm', disabled: true },
      { insert: [{ id: 'xiaoai-verification', name: observer }] },
    ]),
  );
  const guard = join(sandbox, 'network-guard.mjs');
  await writeFile(
    guard,
    `const original=globalThis.fetch;globalThis.fetch=async function(input,init){const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw new Error('External network disabled in Open-XiaoAI verification');if(url.port==='7891'){
        if(url.pathname==='/health')return Response.json({ready:true,engine:'breeze-mlx'});
        const fs=await import('node:fs');
        const deadline=Date.now()+10000;
        while(!fs.existsSync(process.env.DSH_HOME+'/resolve-audio') && Date.now()<deadline && !init.signal.aborted) await new Promise(r=>setTimeout(r,25));
        const data=Buffer.alloc(1964);
        data.write('RIFF');data.writeUInt32LE(1956,4);data.write('WAVEfmt ',8);data.writeUInt32LE(16,16);data.writeUInt16LE(1,20);data.writeUInt16LE(1,22);data.writeUInt32LE(24000,24);data.writeUInt32LE(48000,28);data.writeUInt16LE(2,32);data.writeUInt16LE(16,34);data.write('data',36);data.writeUInt32LE(1920,40);
        return new Response(data);
      }
      return original(input,init);};\n`,
  );
  const port = await freePort(),
    speakerPort = await freePort();
  host = Bun.spawn(
    [
      'node',
      '--import',
      guard,
      join(runtime, '@deepseek-ai/dsh/lib/bin.js'),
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
    for await (const chunk of stream) logs += new TextDecoder().decode(chunk);
  };
  const drained = Promise.all([
    drain(host.stdout as ReadableStream<Uint8Array>),
    drain(host.stderr as ReadableStream<Uint8Array>),
  ]);
  let token = '';
  for (let i = 0; i < 150; i++) {
    token = logs.match(/\?token=([a-zA-Z0-9_.~-]+)/)?.[1] ?? '';
    if (token) break;
    if (host.exitCode !== null)
      throw new Error(
        'Native DSH exited: ' +
          logs.replace(/\?token=\S+/g, '?token=[redacted]'),
      );
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.ok(token, 'Native DSH login token missing');
  const base = `http://127.0.0.1:${port}`,
    api = base + '/api/plutocrown-open-xiaoai/';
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
  async function request(path: string, body?: unknown): Promise<any> {
    const response = await fetch(api + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  }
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
    const value = (await response.json()) as {
      result?: { ok: boolean; value?: unknown; error?: unknown };
    };
    assert.equal(value.result?.ok, true, JSON.stringify(value.result?.error));
    return value.result!.value;
  }
  async function waitFor(check: () => Promise<boolean>, label: string) {
    for (let i = 0; i < 150; i++) {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error(
      `Native fixture did not settle (${label}): ` +
        JSON.stringify(await request('status')) +
        '\n' +
        logs.replace(/\?token=\S+/g, '?token=[redacted]'),
    );
  }
  const initial = await request('settings');
  assert.equal(initial.enabled, false);
  assert.equal(initial.token, undefined);
  assert.equal(initial.breezeAutoStart, true);
  await request('settings', { breezeVolume: 80 });
  assert.equal((await request('status')).breezeVolume, 80);
  assert.equal((await request('status')).speakerVolume, null);
  assert.equal(initial.customWake, false);
  assert.equal(initial.dialogueLights, false);
  await request('settings', { dialogueLights: true });
  assert.equal((await request('target')).dialogueLights, true);
  assert.equal(initial.continuous, false);
  assert.equal(initial.bargeIn, false);
  await request('settings', { bargeIn: true });
  await request('settings', { continuous: false });
  assert.equal((await request('target')).bargeIn, true);
  await request('settings', { bargeIn: false });
  await request('settings', { continuous: true });
  assert.equal((await request('target')).continuous, true);
  assert.equal((await request('status')).followupState, 'off');
  await request('settings', { continuous: false });
  assert.equal(
    (await request('settings', { customWake: true })).customWake,
    true,
  );
  assert.equal((await request('status')).breezeState, 'idle');
  await request('settings', { breezeAutoStart: false });
  assert.notEqual((await fetch(api + 'settings')).status, 200);
  const rejected = await fetch(api + 'settings', {
    method: 'POST',
    headers: { ...headers, Origin: 'https://untrusted.test' },
    body: JSON.stringify({ enabled: true }),
  });
  assert.notEqual(rejected.status, 200);
  assert.equal((await request('settings')).enabled, false);
  for (const [sessionId, agentPreset] of [
    ['speaker-a', 'standard'],
    ['speaker-b', 'minimal'],
  ])
    await rpc('session/create', {
      request: { sessionId, agentPreset, cwd: sandbox },
    });
  assert.equal(
    (await request('target', { sessionId: 'speaker-a' })).takeover,
    false,
  );
  const invalid = await fetch(api + 'target', {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'missing-session' }),
  });
  assert.equal(invalid.status, 400);
  const stale = await fetch(api + 'settings', {
    method: 'POST',
    headers,
    body: JSON.stringify({ targetSession: 'speaker-b' }),
  });
  assert.equal(stale.status, 400);
  await request('settings', {
    enabled: true,
    takeover: true,
    bindHost: '127.0.0.1',
    advertiseHost: '127.0.0.1',
    peerAddress: '127.0.0.1',
    port: speakerPort,
  });
  const staleSwitch = await fetch(api + 'takeover', {
    method: 'POST',
    headers,
    body: JSON.stringify({ sessionId: 'speaker-b', takeover: false }),
  });
  assert.equal(staleSwitch.status, 400);
  assert.equal(
    (await request('takeover', { sessionId: 'speaker-a', takeover: false }))
      .takeover,
    false,
  );
  assert.equal((await request('target')).targetSession, 'speaker-a');
  assert.equal(
    (await request('takeover', { sessionId: 'speaker-a', takeover: true }))
      .takeover,
    true,
  );
  const connection = await request('connection', {});
  let interruptions = 0,
    spoken = 0;
  let deviceLevel = 24;
  speaker = new WebSocket(connection.url);
  let frames = 0;
  speaker.on('message', (raw, binary) => {
    if (binary) {
      frames++;
      return;
    }
    const command = JSON.parse(raw.toString()).Request;
    if (command.payload === COMMANDS.abort_native) interruptions++;
    if (command.payload === "/usr/sbin/tts_play.sh '模拟回答'") spoken++;
    const volumeAction = z.string().safeParse(command.payload);
    const volume =
      volumeAction.success &&
      /^set -- (read|set (\d+))\n/.exec(volumeAction.data);
    if (volume && volume[2]) deviceLevel = Number(volume[2]);
    const data =
      command.command === 'get_version'
        ? 'offline-speaker'
        : {
            exit_code: 0,
            stdout:
              command.payload === COMMANDS.refresh
                ? 'model=mock\nrom=mock\nmic=on\n'
                : volume
                  ? String(deviceLevel)
                  : '',
          };
    speaker!.send(
      JSON.stringify({ Response: { id: command.id, code: 0, data } }),
    );
  });
  await waitFor(async () => (await request('status')).ready, 'speaker ready');
  assert.equal((await request('status')).speakerVolume, 24);
  assert.equal((await request('volume', { volume: 35 })).speakerVolume, 35);
  assert.equal((await request('status')).breezeVolume, 80);
  assert.equal((await request('status')).speakerVolume, 35);
  const send = (id: string, text: string) =>
    speaker!.send(
      JSON.stringify({
        Event: {
          event: 'instruction',
          data: {
            NewLine: JSON.stringify({
              header: {
                namespace: 'SpeechRecognizer',
                name: 'RecognizeResult',
                dialog_id: id,
              },
              payload: { is_final: true, results: [{ text }] },
            }),
          },
        },
      }),
    );
  const claims = async () =>
    (
      await fetch(base + '/api/xiaoai-verification/claims', { headers })
    ).json() as Promise<any[]>;
  send('first', 'first literal voice fixture');
  await waitFor(
    async () => (await claims()).length === 1,
    'first native user turn',
  );
  assert.equal((await claims())[0].sessionId, 'speaker-a');
  assert.equal((await claims())[0].message.source.kind, 'user');
  assert.deepEqual((await claims())[0].message.content, [
    { type: 'text', text: 'first literal voice fixture' },
  ]);
  const turnSchema = z.array(
    z.object({
      tools: z.array(z.string()),
      origins: z.array(z.enum(['native', 'continuous', 'playback', 'other'])),
      voice: z.boolean(),
      typed: z.boolean(),
      skill: z.boolean(),
    }),
  );
  const turns = async () =>
    turnSchema.parse(
      await (
        await fetch(base + '/api/xiaoai-verification/turns', { headers })
      ).json(),
    );
  await waitFor(
    async () => (await turns()).length >= 2,
    'model received tool result',
  );
  const [voice, afterPlayback] = await turns();
  assert.deepEqual(voice.origins, ['native']);
  assert.equal(voice.voice, true);
  assert.equal(afterPlayback.voice, true);
  assert.equal(afterPlayback.typed, false);
  assert.equal(voice.skill, true);
  for (const name of [
    'xiaoai_say',
    'voice_library',
    'breeze_tts',
    'voice_play',
  ])
    assert.ok(voice.tools.includes(name));
  assert.equal(spoken, 1);
  const post = await fetch(base + '/api/xiaoai-verification/typed', {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(post.status, 200, await post.text());
  await waitFor(
    async () => (await turns()).length >= 3,
    'ordinary text after speech',
  );
  const typed = (await turns())[2];
  assert.deepEqual(typed.origins, ['other']);
  assert.equal(typed.voice, false);
  assert.equal(typed.typed, true);
  const background = await fetch(base + '/api/xiaoai-verification/typed', {
    method: 'POST',
    headers,
    body: '{}',
  });
  assert.equal(background.status, 200);
  const jobs = async () =>
    z
      .array(
        z.object({ kind: z.string(), status: z.string(), owner: z.string() }),
      )
      .parse(
        await (
          await fetch(base + '/api/xiaoai-verification/jobs', { headers })
        ).json(),
      );
  await waitFor(
    async () => (await turns()).length >= 5,
    'model proceeds before synthesis resolves',
  );
  assert.ok(
    (await jobs()).some(
      (j) =>
        j.kind === 'breeze' &&
        j.owner === 'speaker-a' &&
        j.status === 'running',
    ),
  );
  assert.equal(frames, 0);
  await writeFile(join(sandbox, 'resolve-audio'), 'ok');
  await waitFor(
    async () =>
      (await jobs()).some(
        (j) => j.kind === 'breeze' && j.status === 'completed',
      ),
    'background playback',
  );
  assert.ok(frames > 0);
  console.log(
    'Native DSH Breeze job verified: next model step before synthesis, session owner and PCM finish.',
  );

  await request('target', { sessionId: 'speaker-b' });
  send('first', 'duplicate must not run');
  send('second', 'second literal voice fixture');
  await waitFor(
    async () => (await claims()).length === 2,
    'second native user turn',
  );
  assert.equal((await claims())[1].sessionId, 'speaker-b');
  assert.equal(interruptions, 2);
  await request('target', { sessionId: '' });
  assert.equal((await request('settings')).takeover, false);
  const persisted = JSON.parse(
    await readFile(
      join(profile, 'data/plutocrown-open-xiaoai/settings.json'),
      'utf8',
    ),
  );
  assert.equal(persisted.targetSession, '');
  assert.equal(persisted.takeover, false);
  assert.equal(persisted.breezeAutoStart, false);
  assert.equal(persisted.breezeVolume, 80);
  assert.equal(persisted.speakerVolume, undefined);
  assert.equal(persisted.customWake, true);
  assert.equal(persisted.dialogueLights, true);
  await request('settings', { breezeAutoStart: true });
  assert.equal((await request('status')).breezeState, 'idle');
  const receiptText = await readFile(
    join(profile, 'data/plutocrown-open-xiaoai/receipts.json'),
    'utf8',
  );
  assert.doesNotMatch(receiptText, /literal voice fixture/);
  const enableBridge = async (enabled: boolean) => {
    const result = z
      .object({ changed: z.boolean(), error: z.unknown().optional() })
      .parse(
        await rpc('pluginManager/setBundleEnabled', {
          name: '@plutocrown/dsh-open-xiaoai',
          enabled,
        }),
      );
    assert.ok(result.changed && !result.error, JSON.stringify(result));
  };
  await enableBridge(false);
  await waitFor(
    async () => speaker?.readyState === WebSocket.CLOSED,
    'socket closed on unload',
  );
  const rebind = createServer();
  await new Promise<void>((resolve, reject) => {
    rebind.once('error', reject);
    rebind.listen(speakerPort, '127.0.0.1', resolve);
  });
  await new Promise<void>((resolve) => rebind.close(() => resolve()));
  await enableBridge(true);
  await waitFor(
    async () => (await request('status')).listening,
    'bridge bound again after reload',
  );
  host.kill('SIGTERM');
  await host.exited;
  await drained;
  console.log(
    'Verified native DSH settings/authentication, target selection without preset changes, simulated speaker → native user turns → tool output, voice vs. typed origin, skill catalog, takeover, deduplication, persistent policy and port cleanup; no legacy project, real model or device.',
  );
} finally {
  speaker?.terminate();
  if (host && host.exitCode === null) {
    host.kill('SIGKILL');
    await host.exited;
  }
  await rm(sandbox, { recursive: true, force: true });
}
