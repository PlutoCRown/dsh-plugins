import * as React from 'react';
import { browserSpeechEnvironment, browserVoices, type BrowserSpeechSettings } from './browser-speech.js';
import { t, useI18n } from './i18n.js';
import { saveSettings } from './settings.js';
import { shared } from './state.js';
import { notify, useSharedForce } from './subscription.js';
import { ProviderPanel, SettingsField, TtsRange, TtsSelect } from './widgets.js';

export function BrowserSpeechPanel({ onStatus }: { onStatus(status: string): void }) {
  useI18n();
  useSharedForce();
  const environment = React.useMemo(() => browserSpeechEnvironment(), []);
  const [voices, setVoices] = React.useState(() => browserVoices(environment));
  const refresh = () => setVoices(browserVoices(environment));
  React.useEffect(() => {
    const changed = () => setVoices(browserVoices(environment));
    environment?.synthesis.addEventListener('voiceschanged', changed);
    changed();
    return () => environment?.synthesis.removeEventListener('voiceschanged', changed);
  }, [environment]);
  const status = !environment ? 'fail' : voices.length ? 'ok' : 'unset';
  React.useEffect(() => onStatus(status), [status]);

  const preferences = shared.browser;
  const selected = preferences.voiceURI ? JSON.stringify([preferences.voiceURI, preferences.lang]) : '';
  const options = [
    ['', t('browser.defaultVoice')],
    ...voices.map((voice) => [
      JSON.stringify([voice.voiceURI, voice.lang]),
      `${voice.name} (${voice.lang})`,
      t(voice.localService ? 'browser.localVoice' : 'browser.onlineVoice'),
    ]),
  ];
  const missing = selected && !options.some((option) => option[0] === selected);
  if (missing) options.push([selected, t('browser.missingVoice')]);
  const change = <K extends keyof BrowserSpeechSettings>(key: K, value: BrowserSpeechSettings[K]) => {
    shared.browser[key] = value;
    saveSettings();
    notify();
  };
  const range = (key: 'rate' | 'pitch' | 'volume', label: string, min: number, max: number, format: (value: number) => string) => (
    <SettingsField label={label}>
      <TtsRange label={label} value={preferences[key]} min={min} max={max}
        step={key === 'volume' ? 0.05 : 0.1} format={format}
        onChange={(value) => change(key, value)} />
    </SettingsField>
  );
  return (
    <ProviderPanel title={t('browser.title')} description={t('browser.description')} status={status}>
      {!environment ? <div className="dsh-tts-error" role="status">{t('browser.unsupported')}</div> : (
        <>
          <SettingsField label={t('field.voice')} note={t('browser.voiceHint')}>
            <TtsSelect label={t('field.voice')} value={selected} options={options}
              onChange={(value: string) => {
                const voice = voices.find((item) => JSON.stringify([item.voiceURI, item.lang]) === value);
                shared.browser.voiceURI = voice?.voiceURI ?? '';
                shared.browser.lang = voice?.lang ?? '';
                saveSettings();
                notify();
              }} />
            <button type="button" className="dsh-tts-browse" onClick={refresh}>{t('browser.refreshVoices')}</button>
          </SettingsField>
          {missing ? <div className="dsh-tts-error" role="status">{t('browser.voiceMissing')}</div> : null}
          {!voices.length ? <div className="dsh-tts-note" role="status">{t('browser.voicesLoading')}</div> : null}
          {range('rate', t('field.rate'), 0.5, 2, (value) => `${value.toFixed(1)}x`)}
          {range('pitch', t('field.pitch'), 0, 2, (value) => value.toFixed(1))}
          {range('volume', t('field.volume'), 0, 1, (value) => `${Math.round(value * 100)}%`)}
          <div className="dsh-tts-note">{t('browser.limits')}</div>
        </>
      )}
    </ProviderPanel>
  );
}
