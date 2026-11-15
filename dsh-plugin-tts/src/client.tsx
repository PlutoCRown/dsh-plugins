// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import { mount as mountAutoRead } from './client/auto-read.js';
import { mount as mountI18n } from './client/i18n.js';
import { mount as mountOverlay } from './client/overlay.js';
import { mount as mountPlayback } from './client/playback.js';
import { mount as mountReadButton } from './client/read-button.js';
import { bind } from './client/runtime.js';
import { mount as mountSettings } from './client/settings.js';
import { mount as mountSettingsPanel } from './client/settings-panel.js';
import { mount as mountStyles } from './client/styles.js';
import type { ClientContext } from './client/types.js';

export const inject = ['slots', 'locale'];

export function apply(next: ClientContext): void {
  bind(next);
  mountI18n();
  mountSettings();
  mountStyles();
  mountPlayback();
  mountOverlay();
  mountAutoRead();
  mountReadButton();
  mountSettingsPanel();
}
