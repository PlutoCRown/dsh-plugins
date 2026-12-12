import type * as React from 'react';
export interface ClientContext {
  effect(setup: () => () => void, label?: string): unknown;
  locale: {
    register(
      namespace: string,
      dictionaries: Record<string, Record<string, string>>,
    ): () => void;
    bind(namespace: string): (key: string) => string;
  };
  slots: {
    inject(slot: string, setup: () => () => void): () => void;
    register<P extends object>(
      options: {
        name: string;
        id: string;
        order?: number;
        label?: () => string;
        locale?: string;
      },
      component: React.ComponentType<P>,
    ): () => void;
  };
}
