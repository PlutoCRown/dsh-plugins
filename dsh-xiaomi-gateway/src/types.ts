export interface Profile { dir?: string; home?: string; name?: string }
export interface Settings { gatewayUrl: string; gatewayDid: string; autoLogin: boolean }
export interface HostContext {
  get(name: 'profileContext'): Profile | undefined;
  effect(setup: () => void | (() => void | Promise<void>)): unknown;
  on(event: 'dispose', listener: () => void | Promise<void>): unknown;
  webServer: { host: string; protocol: 'http:' | 'https:' };
  connection: { fetch: { register(route: { path: string; methods: readonly ('GET' | 'POST')[]; requestBody: 'buffered'; fetch(request: Request): Promise<Response> }): () => void } };
}
export interface AuthStatus { authorized: boolean; state: string; id?: string; expires_at?: number; error?: string }
