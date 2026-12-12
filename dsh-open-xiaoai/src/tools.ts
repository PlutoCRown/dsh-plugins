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

// Keep the routing decision visible even when the model skips the skill body.
const replyPolicy =
  '用户指定声音优先，“说话好听一点”“温柔点”从本句起直接用 breeze_tts。否则按本轮目的选声音。问问题求答案、执行任务和确认结果，优先用 xiaoai_say 快速回复。聊天优先用 breeze_tts 自然、有感情地回应，包括打招呼、普通闲聊、玩笑和陪伴，无需明显情绪，不先用原声应答。“你今天过得怎么样？”属于聊天。';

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
        '用小爱原生 TTS 快速回复问题、任务执行结果或用户指定的原声播报。聊天（含普通闲聊）或要求声音更好听时用 breeze_tts。普通文字对话默认静默。',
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
        '用 Breeze 合成并在小爱音箱播报，不保存。聊天首选，包括普通闲聊、问候、陪伴、情感交流。用户说“说话好听一点”或要求温柔自然的声音时直接用它。也用于已授权的叫醒和提醒。普通文字对话默认静默。',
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
    if (!voice)
      return '本轮不是小爱音箱输入。即使聊天也默认只回复文字。仅在用户明确要求音箱播报或已授权的提醒到期时才出声，此时聊天或要求好听的声音优先用 breeze_tts。';
    return `本轮来自小爱音箱原生语音输入。用户要求静默时只回文字，否则用一两句自然口语播报一次。${replyPolicy}指定播放预制语音时可直接 voice_play。先确认操作结果再播报，不朗读隐私或工具细节。播报成功后不要重复播放，失败则在对话里简短说明。仅本轮有效。`;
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
        '小爱音箱语音回复。问问题、执行任务用原生 TTS 快速回复，闲聊、陪伴或要求“说话好听一点”时用 Breeze 情感回复。也用于授权的叫醒、提醒及预制语音管理与播放。',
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
