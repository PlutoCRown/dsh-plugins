// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import zh from '../../locale/zh.json' with { type: 'json' };
import en from '../../locale/en.json' with { type: 'json' };
import { CLIENT_BUILD } from './build.js';
import { domLevelsFor, domTextForEl, loggedSlotKeys } from './message-text.js';
import { ctx } from './runtime.js';
import { shared } from './state.js';
import { dismissToast, showToast } from './toast.js';

export const NS = 'plutocrown.tts';

type Dict = Record<string, string>;
const zhText = zh as Dict;
const enText = en as Dict;
const dictionaries: Record<string, Dict> = { zh: zhText, en: enText };

let translate: ((key: string) => string) | undefined;

export function mount(): void {
  ctx.effect(() => ctx.locale.register(NS, dictionaries));
  translate = ctx.locale.bind(NS);
  const host = window as unknown as Record<string, unknown>;
  try {
    host.__dshTtsI18n = { dict: dictionaries };
  } catch {
    /* debug hook is optional */
  }
  try {
    host.__dshTtsToast = {
      show: (text: string, kind?: string, action?: unknown) =>
        showToast(text, kind, action),
      dismiss: () => dismissToast(),
      current: () => shared.toast,
    };
  } catch {
    /* debug hook is optional */
  }
  try {
    host.__dshTtsDebug = {
      build: CLIENT_BUILD,
      slotShapes: () => Object.assign({}, loggedSlotKeys),
      domTextFor: (el: Element) => domTextForEl(el),
      dump: () => {
        const out: { slots: object; buttons: object[]; error?: string } = {
          slots: Object.assign({}, loggedSlotKeys),
          buttons: [],
        };
        try {
          const els = document.querySelectorAll('.dsh-tts-mini');
          for (let i = 0; i < els.length; i++) {
            const el = els[i]!;
            const text = domTextForEl(el) || '';
            const levels = domLevelsFor(el).map(
              (level) => level.depth + ':' + level.len,
            );
            out.buttons.push({
              index: i,
              textLen: text.length,
              levels,
              preview: text.slice(0, 80),
            });
          }
        } catch (error) {
          out.error = String(error instanceof Error ? error.message : error);
        }
        return out;
      },
    };
  } catch {
    /* debug hook is optional */
  }
}

function fallback(key: string): string {
  const preferred =
    typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')
      ? zhText
      : enText;
  return preferred[key] ?? enText[key] ?? key;
}

export function t(key: string, params?: Record<string, unknown>): string {
  let text = translate ? translate(key) : fallback(key);
  if (!(key in zhText) && typeof console !== 'undefined') {
    try {
      console.warn('[tts i18n] missing key: ' + key);
    } catch {
      /* console can be unavailable */
    }
  }
  if (params) {
    for (const name of Object.keys(params)) {
      text = String(text)
        .split('{' + name + '}')
        .join(String(params[name]));
    }
  }
  return text;
}

export function useI18n(): void {
  const [, setRevision] = React.useState(0);
  React.useEffect(
    () => ctx.locale.subscribe(() => setRevision((revision) => revision + 1)),
    [],
  );
}

interface HostError {
  i18n?: { code?: string; params?: Record<string, unknown> };
  error?: unknown;
  message?: unknown;
}

export function hostErrText(obj: HostError | null | undefined): string {
  const i18n = obj && obj.i18n;
  if (i18n && i18n.code && zhText[i18n.code] !== undefined) {
    const translated = t(i18n.code, i18n.params);
    if (translated !== i18n.code) {
      if (translated.includes('{') && obj && (obj.error || obj.message)) {
        return translated + '\n' + String(obj.error || obj.message);
      }
      if (i18n.code.indexOf('host.gsv') === 0 && obj && obj.error) {
        const raw = String(obj.error);
        const cut = raw.indexOf('：');
        const detail = (cut >= 0 ? raw.slice(cut + 1) : raw).trim();
        if (detail && detail !== translated) return translated + '\n' + detail;
      }
      return translated;
    }
  }
  if (obj && obj.error) return String(obj.error);
  if (obj && obj.message) return String(obj.message);
  return String(obj);
}
