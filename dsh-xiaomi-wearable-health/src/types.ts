export const PACKAGE = '@plutocrown/dsh-xiaomi-wearable-health';
export const API = '/api/plutocrown-xiaomi-wearable-health/';
export const REGIONS = ['cn', 'sg', 'de', 'us', 'ru', 'i2'] as const;
export type Region = (typeof REGIONS)[number];
export interface Settings {
  region: Region;
  timezone: string;
}
export interface Session {
  user_id: string;
  c_user_id: string;
  service_token: string;
  ssecurity: string;
  region: Region;
  created_at: string;
  extra_cookies: Record<string, string>;
  pass_token: string;
  device_id: string;
  renewed_at: string | null;
}
export interface Profile {
  dir?: string;
  home?: string;
  name?: string;
}
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export class HealthError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HealthError';
  }
}
export const cancelled = () => new HealthError('cancelled', '读取已取消。');
export function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new HealthError('invalid_response', '运动健康响应格式无效。');
  return value as Record<string, any>;
}
export interface AuthView {
  phase:
    | 'idle'
    | 'pending'
    | 'succeeded'
    | 'expired'
    | 'failed'
    | 'confirmation_required';
  loginUrl?: string;
  qrData?: string;
  confirmationUrl?: string;
  expiresAt?: number;
}
export interface Execution {
  signal: AbortSignal;
}
export interface Tool {
  name: string;
  description: string;
  timeoutMs: number;
  parameters: Record<string, unknown>;
  output: {
    schema: { type: string };
    render(args: unknown, value: string): { type: 'text'; text: string }[];
  };
  execute(args: Record<string, unknown>, execution: Execution): Promise<string>;
}
export interface HostContext {
  get(name: 'profileContext'): Profile | undefined;
  get(
    name: 'plutocrownWearableHealth',
  ): import('./service.js').HealthService | undefined;
  provide(
    name: 'plutocrownWearableHealth',
    service: import('./service.js').HealthService,
  ): void;
  effect(setup: () => () => void, label?: string): unknown;
  on(event: 'dispose', callback: () => void): unknown;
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
  tools: { register(tool: Tool): () => void };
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
}
