import type * as React from 'react';
import type { EvidenceBase } from './scanner.js';

// React 18 forwards these native HTML attributes but its pinned types predate them.
declare module 'react' {
  interface HTMLAttributes<T> {
    popover?: 'auto' | 'manual' | 'hint';
    inert?: '';
  }
  interface ButtonHTMLAttributes<T> {
    popovertarget?: string;
    popovertargetaction?: 'show' | 'hide' | 'toggle';
  }
}

export type CapabilityKey =
  'third' | 'context' | 'tool' | 'skill' | 'ui' | 'client';
export type FilterKey = 'all' | 'official' | CapabilityKey;
export interface IconProps {
  size?: number;
}
export type Translator = (
  key: string,
  values?: Record<string, string | number>,
) => string;
export type RevealDirectory = (directory: string) => Promise<unknown>;
export interface TooltipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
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
  slots: {
    inject(slot: string, setup: () => () => void): unknown;
    register<P extends object>(
      options: SlotRegistration,
      component: React.ComponentType<P>,
    ): () => void;
  };
  remote: {
    session: {
      canOpenWorkspacePath(): Promise<RemoteResult<boolean>>;
      openWorkspacePath(options: {
        path: string;
        action: 'reveal';
      }): Promise<RemoteResult<unknown>>;
    };
  };
}
