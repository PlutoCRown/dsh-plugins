import type * as React from 'react';

export interface Slots {
  inject(slot: string, setup: () => void | (() => void)): unknown;
  register(options: Record<string, unknown>, component: React.ComponentType<any>): () => void;
}

export interface ClientContext {
  slots?: Slots;
  get?(name: string): unknown;
  effect(setup: () => void | (() => void), label?: string): unknown;
}
