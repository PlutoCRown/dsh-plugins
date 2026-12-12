import type * as React from 'react';
import type { EvidenceBase } from './scanner.js';

// DSH renders with React 19. The workspace's pinned React 18 types lack these props.
declare module 'react' {
  interface HTMLAttributes<T> {
    popover?: 'auto' | 'manual' | 'hint';
    inert?: boolean;
  }
  interface ButtonHTMLAttributes<T> {
    popoverTarget?: string;
    popoverTargetAction?: 'show' | 'hide' | 'toggle';
  }
}

export type CapabilityKey =
  | 'third'
  | 'context'
  | 'tool'
  | 'skill'
  | 'ui'
  | 'client';
export type FilterKey =
  | 'all'
  | 'preset'
  | 'global'
  | 'official'
  | CapabilityKey;
export interface ViewProps {
  t: Translator;
  revealDirectory: RevealDirectory;
  sessionId: string;
  useSessions<T>(
    select: (state: {
      byId: Record<
        string,
        { projectionValues?: { agentPreset?: string } } | undefined
      >;
    }) => T,
  ): T;
}
export interface IconProps {
  size?: number;
}
export type Translator = (
  key: string,
  values?: Record<string, string | number>,
) => string;
export type RevealDirectory = (directory: string) => Promise<unknown>;
export interface TooltipProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  text: string;
  children?: React.ReactNode;
  [attribute: `data-${string}`]: string | boolean | undefined;
}
export interface EvidenceRow extends EvidenceBase {
  slot?: string;
  path?: string;
  expression?: string;
  event?: string;
  field?: string;
  service?: string;
  action?: string;
  keyName?: string;
  method?: string;
  routeKind?: string;
  targets?: string[];
  detail?: string;
}
type RemoteResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { message?: string; code?: string } };
interface SlotRegistration {
  name: string;
  id: string;
  order?: number;
  label?: () => string;
  locale?: string;
  inject?: () => Record<string, unknown>;
}
export interface ClientContext {
  effect(setup: () => () => void, label?: string): unknown;
  on(event: string, listener: () => void): unknown;
  locale: {
    register(
      namespace: string,
      dictionaries: Record<string, Record<string, string>>,
    ): () => void;
    bind(namespace: string): Translator;
  };
  remoteAccess: {
    whenAccess(
      action: 'pluginInventory/list',
      setup: () => () => void,
    ): () => void;
  };
  slots: {
    inject(slot: string, setup: () => () => void): () => void;
    register<P extends object>(
      options: SlotRegistration,
      component: React.ComponentType<P>,
    ): () => void;
  };
  remote: {
    desktopFiles: {
      canOpen(): Promise<RemoteResult<boolean>>;
      open(options: {
        path: string;
        action: 'reveal';
      }): Promise<RemoteResult<unknown>>;
    };
  };
}
