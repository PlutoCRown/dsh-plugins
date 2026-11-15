import type * as React from 'react';
export interface ClientContext {
  effect(setup: () => () => void, label?: string): unknown;
  on(event: 'theme/change', listener: () => void): () => void;
  theme: { getTheme(): { active: { colorScheme: 'light' | 'dark' } } };
  locale: {
    register(
      namespace: string,
      dictionaries: Record<string, Record<string, string>>,
    ): () => void;
    bind(namespace: string): (key: string) => string;
  };
  slots: {
    inject(slot: string, setup: () => () => void): unknown;
    register(
      options: {
        name: string;
        id?: string;
        key?: string;
        order?: number;
        label?: () => string;
        locale?: string;
      },
      component: React.ComponentType<any>,
    ): () => void;
  };
}
