import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { VoiceLibrary, clipId, pcm, speechText, synthesize } from './voice.js';
import type {
  HostContext,
  Settings,
  VoiceTool,
  Agent,
  StepMessage,
} from './types.js';
import type { Transport } from './transport.js';

const saveOrFind = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('save'), text: speechText }),
  z.strictObject({
    action: z.literal('list'),
    query: z.string().trim().max(500).default(''),
    offset: z.int().nonnegative().default(0),
  }),
  z.strictObject({ action: z.literal('delete'), id: clipId }),
]);
const speak = z.strictObject({ text: speechText });
const play = z.strictObject({ id: clipId });
const textField = { type: 'string', minLength: 1, maxLength: 500 };
const idField = { type: 'string', pattern: '^[0-9a-f]{24}$' };
const params = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
const output: VoiceTool['output'] = {
  schema: { type: 'string' },
  render: (_, text) => [{ type: 'text', text }],
};
type Speaker = Pick<Transport, 'say' | 'play' | 'speakerSignal'>;
type Execute = VoiceTool['execute'];

export class Speech {
  private epoch = new AbortController();
  private speaking = false;
  private editing = false;
  constructor(
    private root: string,
    private settings: () => Settings,
    private speaker: Speaker,
    private generate = synthesize,
    private onPlayback?: (active: boolean) => void,
    private onSynthesis?: (active: boolean) => void,
  ) {}
  private async play(action: () => Promise<void>) {
    this.onPlayback?.(true);
    try {
      await action();
    } finally {
      this.onPlayback?.(false);
    }
  }
  reset() {
    this.epoch.abort();
    this.epoch = new AbortController();
  }
  private session(agent?: Agent) {
    const id = agent?.session.id;
    if (!id || this.settings().targetSession !== id)
      throw new Error('仅限当前选定的小爱主会话。');
    return id;
  }
  private async broadcast(
    exec: Parameters<Execute>[1],
    action: (signal: AbortSignal, session: string) => Promise<void>,
  ) {
    const id = this.session(exec.agent);
    const settings = this.settings();
    if (!settings.enabled || !settings.takeover)
      throw new Error('音箱接管已关闭，请仅文字回复。');
    if (this.speaking) throw new Error('正在播报，请勿重复调用。');
    const signal = AbortSignal.any([
      exec.signal,
      this.epoch.signal,
      this.speaker.speakerSignal,
    ]);
    signal.throwIfAborted();
    this.speaking = true;
    try {
      await action(signal, id);
      signal.throwIfAborted();
      return JSON.stringify({ status: 'sent' });
    } finally {
      this.speaking = false;
    }
  }
  private async library(input: unknown, exec: Parameters<Execute>[1]) {
    const args = saveOrFind.parse(input);
    const library = new VoiceLibrary(
      this.root,
      this.session(exec.agent),
      this.generate,
    );
    const signal = AbortSignal.any([exec.signal, this.epoch.signal]);
    signal.throwIfAborted();
    if (this.editing) throw new Error('语音库正在处理其他请求。');
    this.editing = true;
    try {
      switch (args.action) {
        case 'save':
          return JSON.stringify(await library.save(args.text, signal));
        case 'list':
          return JSON.stringify(
            await library.list(args.query, args.offset, signal),
          );
        case 'delete':
          return JSON.stringify(await library.remove(args.id));
      }
    } finally {
      this.editing = false;
    }
  }
  tools(): VoiceTool[] {
    const tool = (
      name: string,
      description: string,
      parameters: VoiceTool['parameters'],
      run: Execute,
    ): VoiceTool => ({
      name,
      description,
      parameters,
      output,
      timeoutMs: 370000,
      async execute(input, exec) {
        try {
          return await run(input, exec);
        } catch (error) {
          if (
            error instanceof Error &&
            'code' in error &&
            error.code === 'ENOENT'
          )
            throw new Error('本会话中找不到这条预制语音，请重新查询。');
          throw error;
        }
      },
    });
    return [
      tool(
        'xiaoai_say',
        '用小爱原生 TTS 播报，延迟低。适合需要快速响应的简单任务、简短问答或用户指定原声播报。',
        params({ text: textField }, ['text']),
        (input, exec) => {
          const { text } = speak.parse(input);
          return this.broadcast(exec, (signal) =>
            this.play(() => this.speaker.say(text, signal)),
          );
        },
      ),
      tool(
        'breeze_tts',
        '用 Breeze 合成自然、有情感的语音并在小爱音箱播报，不保存。适合非快速响应需求（如长任务结果、闲聊陪伴、授权提醒）或要求声音更好听时使用。',
        params({ text: textField }, ['text']),
        (input, exec) => {
          const { text } = speak.parse(input);
          return this.broadcast(exec, async (signal) => {
            this.onSynthesis?.(true);
            try {
              const wav = await this.generate(text, signal);
              signal.throwIfAborted();
              await this.play(() => this.speaker.play(pcm(wav), signal));
            } finally {
              this.onSynthesis?.(false);
            }
          });
        },
      ),
      tool(
        'voice_library',
        '管理当前小爱主会话的预制语音，静默操作。save 传 text 合成并保存，list 可按 query 查询文字或 ID，每页 20 条，delete 传 id 删除。',
        params(
          {
            action: { type: 'string', enum: ['save', 'list', 'delete'] },
            text: textField,
            query: { type: 'string' },
            offset: { type: 'integer', minimum: 0 },
            id: idField,
          },
          ['action'],
        ),
        (input, exec) => this.library(input, exec),
      ),
      tool(
        'voice_play',
        '在小爱音箱立即播放 voice_library 返回的预制语音 ID。无需启动 Breeze，不再合成。',
        params({ id: idField }, ['id']),
        (input, exec) => {
          const { id } = play.parse(input);
          return this.broadcast(exec, async (signal, session) => {
            const samples = await new VoiceLibrary(this.root, session).audio(
              id,
            );
            signal.throwIfAborted();
            await this.play(() => this.speaker.play(samples, signal));
          });
        },
      ),
    ];
  }
}

// Match the host-generated message identity, not user-controlled text or an RPC prefix alone.
export class VoiceSource {
  constructor(private onTurn?: (agent: Agent, voice: boolean) => void) {}
  private pending = new WeakMap<Agent, string>();
  mark(agent: Agent, message: unknown) {
    const { id } = z.object({ id: z.string() }).parse(message);
    this.pending.set(agent, id);
  }
  hint(agent: Agent, messages: StepMessage[], settings: Settings) {
    const user = messages.findLast((m) => m.source.kind === 'user');
    if (!user) return;
    const voice = this.pending.get(agent) === user.id;
    if (voice) this.pending.delete(agent);
    if (
      !settings.enabled ||
      !settings.takeover ||
      settings.targetSession !== agent.session.id
    )
      return;
    this.onTurn?.(agent, voice);
    if (!voice) return;
    return '本轮来自小爱音箱语音输入，用户此时无法查看直接输出，优先使用语音输出，使用方法阅读 xiaoai-voice skill。';
  }
}

export function registerVoice(
  ctx: HostContext,
  speech: Speech,
  origin: VoiceSource,
  settings: () => Settings,
  createMessage: (input: unknown) => unknown,
) {
  for (const tool of speech.tools()) ctx.effect(() => ctx.tools.register(tool));
  const path = fileURLToPath(
    new URL('../skills/xiaoai-voice/SKILL.md', import.meta.url),
  );
  const content = readFileSync(path, 'utf8');
  ctx.effect(() =>
    ctx.skills.register({
      name: 'xiaoai-voice',
      source: '@plutocrown/dsh-open-xiaoai',
      description:
        '小爱音箱语音输出与预制语音管理。适用于语音输入回复、主动音箱播报或管理预制语音。',
      path,
      content,
      resourceBase: { kind: 'directory', path: dirname(path) },
    }),
  );
  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    const decision = await next();
    if (decision.kind === 'reject' || signal.aborted) return decision;
    const text = origin.hint(agent, messages, settings());
    if (!text) return decision;
    const context = createMessage({
      content: [
        {
          type: 'text',
          text: `<system-reminder>\n${text}\n</system-reminder>`,
        },
      ],
      source: { kind: 'xiaoai-voice', form: 'instructions' },
    });
    return { ...decision, messages: [...decision.messages, context] };
  });
}
