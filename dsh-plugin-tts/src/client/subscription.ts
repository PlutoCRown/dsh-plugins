// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';

export const listeners = new Set();

export function notify() {
        for (const fn of listeners) {
          try {
            fn();
          } catch (e) {}
        }
      }

export function useSharedForce() {
        const [, setN] = React.useState(0);
        React.useEffect(() => {
          const fn = () => setN(n => n + 1);
          listeners.add(fn);
          return () => listeners.delete(fn);
        }, []);
      }
