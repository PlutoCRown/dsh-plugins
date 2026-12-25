import { z } from 'zod';
import type {
  publicSettingsSchema,
  selectionSchema,
  transportSchema,
  statusSchema,
} from './public.js';
export interface Settings {
  enabled: boolean;
  takeover: boolean;
  customWake: boolean;
  continuous: boolean;
  bargeIn: boolean;
  dialogueLights: boolean;
  breezeAutoStart: boolean;
  breezeVolume: number;
  bindHost: string;
  port: number;
  advertiseHost: string;
  peerAddress: string;
  targetSession: string;
  token: string;
}
export type PublicSettings = z.infer<typeof publicSettingsSchema>;
export type Selection = z.infer<typeof selectionSchema>;
export interface Profile {
  dir?: string;
  home?: string;
  name?: string;
  installAnchor?: string;
}
export interface Agent {
  session: { id: string };
  status?: string;
  steer(message: unknown): void;
}
export interface JobOutcome {
  status: 'completed' | 'failed' | 'killed';
  result?: string;
  detail?: string;
}
export interface Jobs {
  start(spec: {
    kind: 'breeze';
    label: string;
    owner: string;
    toolCall?: { callId: string; rootCallId: string };
    run(job: { updateProgress(line: string): void }): {
      cancel(): void;
      done: Promise<JobOutcome>;
    };
  }): string;
}
export interface HostContext {
  jobs: Jobs;
  get(name: 'profileContext'): Profile | undefined;
  effect(
    setup: () => void | (() => void | Promise<void>),
    label?: string,
  ): unknown;
  on(
    event: 'agent/status',
    listener: (event: { agent: Agent; status: string }) => void,
  ): unknown;
  on(
    event: 'agent/pre-step',
    listener: (
      step: { agent: Agent; messages: StepMessage[]; signal: AbortSignal },
      next: () => Promise<Decision>,
    ) => Promise<Decision>,
  ): unknown;
  tools: { register(tool: VoiceTool): () => void };
  skills: {
    register(skill: {
      name: string;
      description: string;
      source: string;
      path: string;
      content: string;
      resourceBase: { kind: 'directory'; path: string };
    }): () => void;
  };
  connection: {
    fetch: {
      register(route: {
        path: string;
        methods: readonly ('GET' | 'POST')[];
        requestBody: 'buffered';
        fetch(request: Request): Promise<Response>;
      }): () => void;
    };
  };
  sessionController: {
    resolveAgent(id: string): Promise<{ error?: unknown; agent?: Agent }>;
  };
}
export const localVoiceOriginSchema = z.enum(['continuous', 'playback']);
export type LocalVoiceOrigin = z.infer<typeof localVoiceOriginSchema>;
export type VoiceOrigin = 'native' | LocalVoiceOrigin;
export interface Recognition {
  id: string;
  text: string;
}
export type ReceiptStatus = 'accepted' | 'delivered' | 'failed' | 'skipped';
export interface Receipt {
  id: string;
  sessionId: string;
  status: ReceiptStatus;
  at: number;
}
export type TransportStatus = z.infer<typeof transportSchema>;
export type InputStatus = Omit<
  z.infer<typeof statusSchema>,
  | keyof TransportStatus
  | keyof Selection
  | 'speakerVolume'
  | 'breezeState'
  | 'followupState'
  | 'lightsError'
>;
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export interface VoiceTool {
  name: string;
  description: string;
  timeoutMs: number;
  parameters: Record<string, unknown>;
  output: {
    schema: { type: 'string' };
    render(args: unknown, value: string): { type: 'text'; text: string }[];
  };
  execute(
    args: unknown,
    execution: {
      agent?: Agent;
      signal: AbortSignal;
      callId?: string;
      rootCallId?: string;
    },
  ): Promise<string>;
}
export interface StepMessage {
  id: string;
  source: { kind: string; rpcId?: string };
}
export type Decision =
  { kind: 'reject' } | { kind: 'enter'; messages: unknown[] };
