import { expect, test } from 'bun:test';
import { runInNewContext } from 'node:vm';
import {
  installFrameTheme,
  readHostTheme,
  type GatewayTheme,
} from '../src/theme.js';

const host = 'http://127.0.0.1:3081';
function palette(scheme: 'light' | 'dark'): GatewayTheme {
  const value = scheme === 'dark' ? '#222222' : '#eeeeee';
  return {
    scheme,
    colors: {
      base: value,
      surface: value,
      muted: value,
      text: value,
      secondary: value,
      tertiary: value,
      border: value,
      accent: '#1234ff',
      hover: value,
      hoverSolid: value,
      active: value,
      error: '#ff1234',
    },
  };
}
function fixture(savedMode: string | null = null) {
  const properties = new Map<string, { value: string; priority: string }>();
  const style = {
    getPropertyValue: (key: string) => properties.get(key)?.value ?? '',
    getPropertyPriority: (key: string) => properties.get(key)?.priority ?? '',
    setProperty(key: string, value: string, priority = '') {
      properties.set(key, { value, priority });
    },
    removeProperty(key: string) {
      const value = properties.get(key)?.value ?? '';
      properties.delete(key);
      return value;
    },
  };
  style.setProperty('--bg', '#101010', 'important');
  const sent: { value: unknown; origin: string }[] = [],
    parent = {
      postMessage(value: unknown, origin: string) {
        sent.push({ value, origin });
      },
    };
  const window = Object.assign(new EventTarget(), { parent });
  let storageFails = false;
  const context = {
    window,
    document: { documentElement: { style } },
    localStorage: {
      getItem(key: string) {
        if (storageFails) throw new Error('Storage unavailable');
        return key === 'setting-mode' ? savedMode : null;
      },
    },
    CSS: {
      supports: (_: string, value: string) => /^#[a-f0-9]{6}$/i.test(value),
    },
  };
  runInNewContext(
    `(${installFrameTheme.toString()})(${JSON.stringify(host)})`,
    context,
  );
  const message = (theme: unknown, origin = host, source: unknown = parent) => {
    window.dispatchEvent(
      Object.assign(new Event('message'), {
        origin,
        source,
        data: { type: 'dsh-gateway-theme', theme },
      }),
    );
  };
  const setMode = (value: string | null) => {
    savedMode = value;
    window.dispatchEvent(
      Object.assign(new Event('storage'), { key: 'setting-mode' }),
    );
  };
  return {
    window,
    style,
    sent,
    properties,
    message,
    setMode,
    failStorage() {
      storageFails = true;
    },
  };
}

test('an unset vendor preference follows live host colors without writing storage or recreating the document', () => {
  const f = fixture();
  expect(f.sent).toEqual([
    { value: { type: 'dsh-gateway-theme-ready' }, origin: host },
  ]);
  f.message(palette('dark'));
  expect(f.style.getPropertyValue('--bg')).toBe('#222222');
  expect(f.style.getPropertyValue('--primary-color')).toBe('#1234ff');
  expect(f.style.getPropertyValue('color-scheme')).toBe('dark');
  f.message(palette('light'));
  expect(f.style.getPropertyValue('--bg')).toBe('#eeeeee');
  expect(f.style.getPropertyValue('color-scheme')).toBe('light');
  // The fixture provides neither setItem, navigation nor transport: sync cannot use them.
});

for (const mode of ['0', '1', '2'])
  test(`saved vendor mode ${mode} wins, and clearing it resumes the latest host theme`, () => {
    const f = fixture(mode);
    f.message(palette('dark'));
    expect(f.style.getPropertyValue('--bg')).toBe('#101010');
    expect(f.style.getPropertyValue('color-scheme')).toBe('');
    f.setMode(null);
    expect(f.style.getPropertyValue('--bg')).toBe('#222222');
    f.setMode(mode);
    expect(f.style.getPropertyValue('--bg')).toBe('#101010');
    expect(f.style.getPropertyPriority('--bg')).toBe('important');
    expect(f.style.getPropertyValue('color-scheme')).toBe('');
  });

test('foreign or malformed messages cannot change colors, and disposal removes listeners and restores owned values', () => {
  const f = fixture();
  f.message(palette('dark'), 'https://foreign.test');
  f.message(palette('dark'), host, {});
  f.message({
    ...palette('dark'),
    colors: { ...palette('dark').colors, error: 'url(https://foreign.test)' },
  });
  expect(f.style.getPropertyValue('--bg')).toBe('#101010');
  f.message(palette('dark'));
  // A later unrelated inline writer retains ownership of its own value.
  f.style.setProperty('--primary-color', '#654321');
  f.window.dispatchEvent(new Event('pagehide'));
  expect(f.style.getPropertyValue('--bg')).toBe('#101010');
  expect(f.style.getPropertyValue('--primary-color')).toBe('#654321');
  f.message(palette('light'));
  expect(f.style.getPropertyValue('--bg')).toBe('#101010');
});

test('unavailable browser storage retracts the host override without breaking the rest of the page', () => {
  const f = fixture();
  f.message(palette('dark'));
  f.failStorage();
  expect(() => f.message(palette('light'))).not.toThrow();
  expect(f.style.getPropertyValue('--bg')).toBe('#101010');
  expect(f.style.getPropertyValue('color-scheme')).toBe('');
});

test('host theme capture reads resolved colors so registered theme overrides are preserved', () => {
  const colors = new Map([
    ['--dsw-alias-bg-base', ' #102030 '],
    ['--dsw-alias-state-business-primary', '#1234ff'],
  ]);
  const result = readHostTheme('dark', {
    getPropertyValue: (key) => colors.get(key) ?? '#222222',
  });
  expect(result.scheme).toBe('dark');
  expect(result.colors.base).toBe('#102030');
  expect(result.colors.accent).toBe('#1234ff');
});
