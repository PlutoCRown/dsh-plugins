// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { ctx } from './runtime.js';
import styles from './styles.css' with { type: 'text' };

// ---------- styles ----------
export const CSS: string = styles;

export function insertCss(css) {
  const tag = document.createElement('style');
  tag.dataset.pluginCss = 'dsh-plugin-tts';
  tag.textContent = css;
  document.head.appendChild(tag);
  return () => {
    if (tag.parentNode) tag.parentNode.removeChild(tag);
  };
}

export function mount(): void {
  ctx.effect(() => insertCss(CSS), 'dsh-plugin-tts: styles');
}
