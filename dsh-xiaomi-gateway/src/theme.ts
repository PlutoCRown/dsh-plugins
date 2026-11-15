export interface GatewayTheme {
  scheme: 'light' | 'dark';
  colors: Record<
    | 'base'
    | 'surface'
    | 'muted'
    | 'text'
    | 'secondary'
    | 'tertiary'
    | 'border'
    | 'accent'
    | 'hover'
    | 'hoverSolid'
    | 'active'
    | 'error',
    string
  >;
}

/** Read resolved host colors, including custom DSH theme overrides. */
export function readHostTheme(
  scheme: GatewayTheme['scheme'],
  style: Pick<CSSStyleDeclaration, 'getPropertyValue'>,
): GatewayTheme {
  const token = (name: string) =>
    style.getPropertyValue('--dsw-alias-' + name).trim();
  return {
    scheme,
    colors: {
      base: token('bg-base'),
      surface: token('bg-layer-2'),
      muted: token('bg-module-platform'),
      text: token('label-primary'),
      secondary: token('label-secondary'),
      tertiary: token('label-tertiary'),
      border: token('border-l3'),
      accent: token('state-business-primary'),
      hover: token('interactive-bg-hover'),
      hoverSolid: token('interactive-bg-hover-solid'),
      active: token('interactive-bg-hover-accent'),
      error: token('state-error-primary'),
    },
  };
}

/** Serialized into the gateway document; keep dependencies inside this function. */
export function installFrameTheme(parentOrigin: string): void {
  if (!parentOrigin || window.parent === window) return;
  const root = document.documentElement.style;
  const aliases: Record<string, keyof GatewayTheme['colors']> = {
    '--white': 'surface',
    '--black': 'text',
    '--bg': 'surface',
    '--bg-global': 'base',
    '--bg-grey': 'muted',
    '--bg-grey-white': 'surface',
    '--bg-dropdown': 'surface',
    '--bg-light-level1': 'surface',
    '--bg-light-level2': 'muted',
    '--text-color-level1': 'text',
    '--text-color-level2': 'text',
    '--text-color-level3': 'secondary',
    '--text-color-level4': 'tertiary',
    '--text-color-level5': 'tertiary',
    '--scroll-bar-color': 'tertiary',
    '--scroll-bar-color-hover': 'secondary',
    '--border-color': 'border',
    '--border-color-secondary': 'border',
    '--bg-grey-level1': 'active',
    '--bg-grey-level2': 'hoverSolid',
    '--bg-grey-level3': 'hover',
    '--bg-grey-level4': 'muted',
    '--bg-grey-level5': 'base',
    '--bg-active': 'active',
    '--primary-text-color': 'accent',
    '--primary-color': 'accent',
    '--primary-color-active': 'accent',
    '--error-color': 'error',
  };
  const previous = new Map<
    string,
    { value: string; priority: string; applied: string }
  >();
  let latest: GatewayTheme | undefined;
  const restore = () => {
    for (const [key, saved] of previous) {
      if (root.getPropertyValue(key) !== saved.applied) continue;
      if (saved.value) root.setProperty(key, saved.value, saved.priority);
      else root.removeProperty(key);
    }
    previous.clear();
  };
  const apply = () => {
    if (!latest) return;
    try {
      // A saved choice, including the vendor's "follow system", takes precedence.
      if (localStorage.getItem('setting-mode') !== null) {
        restore();
        return;
      }
    } catch {
      restore();
      return;
    }
    const write = (key: string, value: string) => {
      if (!previous.has(key))
        previous.set(key, {
          value: root.getPropertyValue(key),
          priority: root.getPropertyPriority(key),
          applied: '',
        });
      root.setProperty(key, value, 'important');
      previous.get(key)!.applied = root.getPropertyValue(key);
    };
    write('color-scheme', latest.scheme);
    for (const [key, color] of Object.entries(aliases))
      write(key, latest.colors[color]);
  };
  const receive = (event: MessageEvent) => {
    if (
      event.source !== window.parent ||
      event.origin !== parentOrigin ||
      event.data?.type !== 'dsh-gateway-theme'
    )
      return;
    const theme = event.data.theme as GatewayTheme | undefined;
    if (
      !theme ||
      !['light', 'dark'].includes(theme.scheme) ||
      !theme.colors ||
      typeof theme.colors !== 'object'
    )
      return;
    for (const key of Object.values(aliases)) {
      const value = theme.colors[key];
      if (
        typeof value !== 'string' ||
        value.length > 256 ||
        !CSS.supports('color', value)
      )
        return;
    }
    latest = theme;
    apply();
  };
  const storage = (event: StorageEvent) => {
    if (event.key === 'setting-mode' || event.key === null) apply();
  };
  window.addEventListener('message', receive);
  window.addEventListener('storage', storage);
  window.addEventListener(
    'pagehide',
    () => {
      window.removeEventListener('message', receive);
      window.removeEventListener('storage', storage);
      restore();
    },
    { once: true },
  );
  window.parent.postMessage({ type: 'dsh-gateway-theme-ready' }, parentOrigin);
}
