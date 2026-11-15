import type * as React from 'react';

export interface Slots {
  inject(slot: string, setup: () => void | (() => void)): unknown;
  register(
    options: Record<string, unknown>,
    component: React.ComponentType<any>,
  ): () => void;
}

export interface ClientContext {
  slots?: Slots;
  get?(name: string): unknown;
  effect(setup: () => void | (() => void), label?: string): unknown;
  locale: {
    register(
      namespace: string,
      dictionaries: Record<string, Record<string, string>>,
    ): () => void;
    bind(namespace: string): (key: string) => string;
    subscribe(listener: () => void): () => void;
  };
}
