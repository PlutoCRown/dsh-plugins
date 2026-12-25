import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { volumeSchema } from './public.js';
import { VoiceLibrary, clipId, pcm, speechText, synthesize } from './voice.js';
import type {
  HostContext,
  Jobs,
  JobOutcome,
  Settings,
  VoiceTool,
  Agent,
  StepMessage,
  VoiceOrigin,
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
const volume = volumeSchema.optional();
const speak = z.strictObject({ text: speechText, volume });
const breezeSpeak = speak.extend({ wait: z.boolean().default(false) });
const play = z.strictObject({ id: clipId, volume });
const volumeHint =
  '通常省略 volume，只有需要大声呼叫人时才传入，仅对本次播报生效。';
const brevityHint =
  '每轮尽量只说一句简短自然的话，直接说重点。不要复述用户的问题或重复用户已知的内容，也不要把长回复拆成多次播报。';
const playbackHint = brevityHint + volumeHint;
const volumeField = {
  type: 'integer',
  minimum: 0,
  maximum: 100,
  description: volumeHint,
};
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
    private onPlayback?: (
      active: boolean,
      agent?: Agent,
      text?: string,
    ) => void,
    private onSynthesis?: (active: boolean) => void,
    private jobs?: Jobs,
  ) {}
  private async play(
    action: () => Promise<void>,
    agent?: Agent,
    text?: string,
  ) {
    this.onPlayback?.(true, agent, text);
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
  private requirePlaybackReady(exec: Parameters<Execute>[1]) {
    const settings = this.settings();
    if (!settings.enabled || !settings.takeover)
      throw new Error('音箱接管已关闭，请仅文字回复。');
    if (this.speaking) throw new Error('正在播报，请勿重复调用。');
    exec.signal.throwIfAborted();
    this.speaker.speakerSignal.throwIfAborted();
  }
  private async broadcast(
    exec: Parameters<Execute>[1],
    action: (signal: AbortSignal) => Promise<void>,
  ) {
    this.requirePlaybackReady(exec);
    const signal = AbortSignal.any([
      exec.signal,
      this.epoch.signal,
      this.speaker.speakerSignal,
    ]);
    signal.throwIfAborted();
    this.speaking = true;
    try {
      await action(signal);
      signal.throwIfAborted();
      return JSON.stringify({ status: 'sent' });
    } finally {
      this.speaking = false;
    }
  }
  private async breeze(input: unknown, exec: Parameters<Execute>[1]) {
    const { text, volume, wait } = breezeSpeak.parse(input);
    const speakNow = (
      signal: AbortSignal,
      progress?: (phase: string) => void,
    ) =>
      this.broadcast({ agent: exec.agent, signal }, async (active) => {
        this.onSynthesis?.(true);
        try {
          progress?.('Synthesizing');
          const wav = await this.generate(text, active);
          active.throwIfAborted();
          const samples = pcm(wav);
          progress?.('Playing');
          await this.play(
            () =>
              this.speaker.play(
                samples,
                active,
                volume ?? this.settings().breezeVolume,
              ),
            exec.agent,
            text,
          );
        } finally {
          this.onSynthesis?.(false);
        }
      });
    // The session ID is only a job owner, not a playback authorization check.
    // Without an owning session, use synchronous playback instead.
    const owner = exec.agent?.session.id;
    if (wait || !this.jobs || !owner) return speakNow(exec.signal);
    this.requirePlaybackReady(exec);
    try {
      const jobId = this.jobs.start({
        kind: 'breeze',
        label: 'Breeze TTS',
        owner,
        ...(exec.callId && exec.rootCallId
          ? { toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } }
          : {}),
        run: (job) => {
          // The host owns the work after admission. The tool call can end immediately.
          const controller = new AbortController();
          const signal = AbortSignal.any([
            controller.signal,
            this.epoch.signal,
            this.speaker.speakerSignal,
          ]);
          const done = speakNow(signal, (line) =>
            job.updateProgress(line),
          ).then<JobOutcome, JobOutcome>(
            (result) => ({ status: 'completed', result }),
            (error) =>
              signal.aborted ||
              (error instanceof Error && error.name === 'AbortError')
                ? { status: 'killed' }
                : {
                    status: 'failed',
                    detail:
                      error instanceof Error
                        ? error.message
                        : 'Breeze TTS failed',
                  },
          );
          return { cancel: () => controller.abort(), done };
        },
      });
      return JSON.stringify({ status: 'accepted', jobId });
    } catch (error) {
      // Minimal has no job controller. DSH rejects it before run() owns any work.
      if (
        error instanceof Error &&
        'code' in error &&
        error.code === 'JOB_CONTROLLER_UNAVAILABLE'
      )
        return speakNow(exec.signal);
      throw error;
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
        '用小爱原生 TTS 快速回复问题、任务执行结果或用户指定的原声播报。聊天（含普通闲聊）或要求声音更好听时用 breeze_tts。可在任意会话中按用户明确要求或已授权提醒播报；普通文字对话默认静默。' +
          playbackHint,
        params({ text: textField, volume: volumeField }, ['text']),
        (input, exec) => {
          const { text, volume } = speak.parse(input);
          return this.broadcast(exec, (signal) =>
            this.play(() => this.speaker.say(text, signal, volume)),
          );
        },
      ),
      tool(
        'breeze_tts',
        '用 Breeze 合成并在小爱音箱播报，不保存。聊天首选，包括普通闲聊、问候、陪伴、情感交流。用户说“说话好听一点”或要求温柔自然的声音时直接用它。也用于已授权的叫醒和提醒。可在任意会话中按用户明确要求或已授权提醒播报；普通文字对话默认静默。' +
          playbackHint,
        params(
          {
            text: textField,
            volume: volumeField,
            wait: {
              type: 'boolean',
              description:
                '默认 false，提交 DSH 后台任务，收到 accepted 后不要等待或重复播报。仅明确要求同步等待时设为 true。',
            },
          },
          ['text'],
        ),
        (input, exec) => this.breeze(input, exec),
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
        '在小爱音箱立即播放 voice_library 返回的预制语音 ID。无需启动 Breeze，不再合成。' +
          playbackHint,
        params({ id: idField, volume: volumeField }, ['id']),
        (input, exec) => {
          const { id, volume } = play.parse(input);
          const session = this.session(exec.agent);
          return this.broadcast(exec, async (signal) => {
            const { samples, text } = await new VoiceLibrary(
              this.root,
              session,
            ).audio(id);
            signal.throwIfAborted();
            await this.play(
              () =>
                this.speaker.play(
                  samples,
                  signal,
                  volume ?? this.settings().breezeVolume,
                ),
              exec.agent,
              text,
            );
          });
        },
      ),
    ];
  }
}

const sourceLabels = {
  native:
    '小爱原生识别，通常由用户主动唤醒，优先视为在对你说话，但未独立验证唤醒词',
  continuous: '小爱持续监听（连续对话），没有新的唤醒依据',
  playback: '小爱持续监听（播报期间收音），可能是插话，也可能是播报回声',
  other: '普通输入，默认只用文字回复',
};
const listeningHint =
  '对持续监听逐条判断是否在对你说话。结合上下文保留明确的追问、回答和指令，即使很短，如“再暗一点”“停一下”。疑似背景音、电视、旁人交谈、回声、误识别或意图不明的片段直接忽略，不追问、不播报、不输出文字、不据此调用工具或中断已有任务。若只有这类片段且没有其他待办，静默结束。';

// Match host-generated IDs, including multiple steers claimed in one step.
export class VoiceSource {
  constructor(private onTurn?: (agent: Agent, voice: boolean) => void) {}
  private pending = new WeakMap<Agent, Map<string, VoiceOrigin>>();
  mark(agent: Agent, message: unknown, origin: VoiceOrigin) {
    const { id } = z.object({ id: z.string() }).parse(message);
    const pending = this.pending.get(agent) ?? new Map<string, VoiceOrigin>();
    pending.set(id, origin);
    // Rejected or cancelled inputs may never reach pre-step.
    if (pending.size > 128) pending.delete(pending.keys().next().value!);
    this.pending.set(agent, pending);
  }
  hint(agent: Agent, messages: StepMessage[], settings: Settings) {
    const pending = this.pending.get(agent);
    const origins = messages
      .filter((m) => m.source.kind === 'user')
      .map(({ id }) => {
        const origin = pending?.get(id) ?? 'other';
        pending?.delete(id);
        return origin;
      });
    if (
      !origins.length ||
      !settings.enabled ||
      !settings.takeover ||
      settings.targetSession !== agent.session.id
    )
      return;
    this.onTurn?.(agent, origins.at(-1) !== 'other');
    if (origins.every((origin) => origin === 'other'))
      return {
        origins,
        text: '本轮不是小爱音箱输入。即使聊天也默认只回复文字。仅在用户明确要求音箱播报或已授权的提醒到期时才出声，此时聊天或要求好听的声音优先用 breeze_tts。',
      };
    const sources = origins
      .map((origin, i) => `第${i + 1}条：${sourceLabels[origin]}`)
      .join('。');
    const listening = origins.some(
      (o) => o === 'continuous' || o === 'playback',
    );
    const text = `本次新增的用户消息按顺序标记来源。${sources}。${listening ? listeningHint : ''}只对需要回应的小爱语音按以下规则处理。用户可能看不到文字，要求静默时只回文字，否则通过音箱回应。${brevityHint}问答直接给答案，执行任务只报结果，闲聊自然接话。用户明确要求详述、朗读或重说时按要求播报。${replyPolicy}指定播放预制语音时可直接 voice_play。先确认操作结果再播报，不朗读隐私或工具细节。breeze_tts 返回 accepted 代表后台已接手，不要等待、轮询或重复播报。用户明确要求停止播报时用 job_kill 取消。除非用户要求文字回复，否则可以不再输出文字，或只写下需要留存的内容，无需复述播报。播报失败时在对话里简短说明。仅本轮有效。`;
    return { origins, text };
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
    const hint = origin.hint(agent, messages, settings());
    if (!hint) return decision;
    const context = createMessage({
      content: [
        {
          type: 'text',
          text: `<system-reminder>\n${hint.text}\n</system-reminder>`,
        },
      ],
      source: {
        kind: 'xiaoai-voice',
        form: 'instructions',
        origins: hint.origins,
      },
    });
    return { ...decision, messages: [...decision.messages, context] };
  });
}
