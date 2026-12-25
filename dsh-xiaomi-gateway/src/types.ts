export interface Profile {
  dir?: string;
  home?: string;
  name?: string;
}
export interface Settings {
  gatewayUrl: string;
  gatewayDid: string;
  autoLogin: boolean;
  agentEnabled: boolean;
  agentEditRules: boolean;
  agentToggleRules: boolean;
  agentVariables: boolean;
  agentDeleteRules: boolean;
}
export interface HostContext {
  get(name: 'profileContext'): Profile | undefined;
  get(name: 'plutocrownGateway'): import('./agent.js').GatewayAgent | undefined;
  provide(
    name: 'plutocrownGateway',
    value: import('./agent.js').GatewayAgent,
  ): void;
  effect(setup: () => void | (() => void | Promise<void>)): unknown;
  on(event: 'dispose', listener: () => void | Promise<void>): unknown;
  tools: { register(tool: GatewayTool): () => void };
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
  webServer: { host: string; protocol: 'http:' | 'https:' };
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
}
export interface GatewayTool {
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
    execution: { signal: AbortSignal; agent?: { session: { id: string } } },
  ): Promise<string>;
}
export interface AuthStatus {
  authorized: boolean;
  state: string;
  id?: string;
  expires_at?: number;
  error?: string;
}
