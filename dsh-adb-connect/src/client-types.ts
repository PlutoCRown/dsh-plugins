import type { ComponentType } from 'react';

export interface AdbCommandSession {
  sessionId?: string;
}

export interface AdbCommandContribution {
  name: string;
  label?: () => string;
  description?: () => string;
  icon?: ComponentType<{ size?: number; className?: string }>;
  available: (session: AdbCommandSession) => boolean;
  ui: { kind: 'action'; run: (session: AdbCommandSession) => void };
}

export interface AdbClientContext {
  effect(run: () => void | (() => void)): void;
  locale: {
    register(
      namespace: string,
      dictionaries: Record<string, Record<string, string>>,
    ): () => void;
    bind(namespace: string): (key: string) => string;
  };
  commandUi: {
    register(contribution: AdbCommandContribution): () => void;
  };
  on(event: 'dispose', listener: () => void): void;
}

export interface ClientResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface ClientEnvironment {
  document: Document;
  fetch(input: string, init?: RequestInit): Promise<ClientResponse>;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
  now(): number;
  AbortController: typeof AbortController;
  URLSearchParams: typeof URLSearchParams;
}
