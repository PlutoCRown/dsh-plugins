export interface Settings {
  enabled: boolean;
  takeover: boolean;
  bindHost: string;
  port: number;
  advertiseHost: string;
  peerAddress: string;
  targetSession: string;
  token: string;
}
export type PublicSettings = Omit<Settings, 'token'> & { tokenSet: boolean };
export interface Selection {
  targetSession: string;
  takeover: boolean;
}
export interface Profile {
  dir?: string;
  home?: string;
  name?: string;
  installAnchor?: string;
}
export interface Agent {
  session: { id: string };
  status?: string;
  followup(message: unknown): void;
}
export interface HostContext {
  get(name: 'profileContext'): Profile | undefined;
  effect(
    setup: () => void | (() => void | Promise<void>),
    label?: string,
  ): unknown;
  on(event: 'dispose', listener: () => void | Promise<void>): unknown;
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
export interface Recognition {
  id: string;
  text: string;
}
export type ReceiptStatus =
  'accepted' | 'delivered' | 'failed' | 'skipped';
export interface Receipt {
  id: string;
  sessionId: string;
  status: ReceiptStatus;
  at: number;
}
export interface TransportStatus {
  listening: boolean;
  connected: boolean;
  ready: boolean;
  clientVersion: string;
  model: string;
  rom: string;
  mic: string;
  playing: string;
  lastSeen: number | null;
  error: string;
}
export interface InputStatus {
  busy: boolean;
  lastText: string;
  lastSession: string;
  lastResult: string;
  received: number;
  delivered: number;
}
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
