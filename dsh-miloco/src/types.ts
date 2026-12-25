export interface Profile {
  home?: string;
  dir?: string;
  name?: string;
  installAnchor?: string;
}
export interface Settings {
  home: string;
  readOnly: boolean;
  pushEnabled: boolean;
  targetSession: string;
  pushToken: string;
  eventMappings: import('./event-templates.js').EventMapping[];
}
export interface AccountStatus {
  connected: boolean;
  bound: boolean;
  authState: 'ok' | 'degraded' | 'unknown';
  message: string;
}
export interface AuthorizationFlow {
  id: string;
  url: string;
  expiresAt: number;
}
export interface TargetSelection {
  targetSession: string;
  pushEnabled: boolean;
}
export interface ToolExecution {
  signal: AbortSignal;
  agent?: Agent;
}
export interface Agent {
  session: { id: string; header?: { agentPreset?: string } };
  status?: string;
  inject?(message: unknown): void;
  steer?(message: unknown): void;
  followup(message: unknown): void;
}
export interface SessionEvent {
  type: string;
  data: {
    turn?: number;
    message?: { content: { type: string; text?: string }[] };
    reason?: { kind?: string };
  };
}
export interface EventInput {
  gatewaySource?: string;
  id: string;
  text: string;
  lane?: string;
  sourceSession?: string;
  timeoutMs?: number;
}
export interface Delivery {
  id: string;
  status: 'accepted' | 'completed' | 'failed' | 'unconfirmed';
  sessionId: string;
  reply?: string;
  transitions?: import('./events.js').Transition[];
}
export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  timeoutMs?: number;
  output: {
    schema: { type: string };
    render(args: unknown, value: string): { type: 'text'; text: string }[];
  };
  execute(
    args: Record<string, unknown>,
    execution: ToolExecution,
  ): Promise<string>;
}
export interface MilocoService {
  settings(): Promise<Settings>;
  request(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<any>;
  automation(
    args: import('./automation.js').AutomationArgs,
    signal: AbortSignal,
  ): Promise<unknown>;
  directory: string;
}
export interface HostContext {
  inject(
    deps: ['plutocrownGateway'],
    mount: (ctx: {
      plutocrownGateway: import('./gateway-events.js').GatewayReader;
      effect(setup: () => () => void): unknown;
    }) => void,
  ): unknown;
  get(name: 'profileContext'): Profile | undefined;
  get(name: 'plutocrownMiloco'): MilocoService | undefined;
  provide(name: string, value: unknown): void;
  effect(
    setup: () => void | (() => void | Promise<void>),
    label?: string,
  ): unknown;
  on(event: 'dispose', listener: () => void | Promise<void>): unknown;
  on(
    event: 'agent/inbox/claimed',
    listener: (event: {
      agent: Agent;
      message: { source?: { rpcId?: string } };
      turn: number;
    }) => void,
  ): unknown;
  on(
    event: 'session/event',
    listener: (session: { id: string }, event: SessionEvent) => void,
  ): unknown;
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
  webServer: {
    register(route: {
      kind: 'exact';
      auth: 'anonymous';
      path: string;
      handler(
        req: import('node:http').IncomingMessage,
        res: import('node:http').ServerResponse,
      ): Promise<void>;
    }): () => void;
  };
  sessionController: {
    resolveAgent(id: string): Promise<{ error?: unknown; agent?: Agent }>;
    create(input: { sessionId: string; cwd: string }): Promise<unknown>;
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
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
