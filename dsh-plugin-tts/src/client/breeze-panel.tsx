import * as React from 'react';
import type { BreezeStatus } from '../breeze.js';
import { hostErrText, t, useI18n } from './i18n.js';
import { shared } from './state.js';
import { saveSettings, pullHostBreeze } from './settings.js';
import { notify, useSharedForce } from './subscription.js';
import { ProviderPanel, SettingsField, TextInput } from './widgets.js';

type NumericKey = 'cfgScale' | 'seed' | 'maxTokens';
export function BreezePanel({
  onStatus,
}: {
  onStatus(state: string): void;
}) {
  useI18n();
  useSharedForce();
  const [url, setUrl] = React.useState(shared.breeze.baseUrl);
  const [status, setStatus] = React.useState<BreezeStatus | null>(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    setUrl(shared.breeze.baseUrl);
  }, [shared.breeze.baseUrl]);
  const refresh = async (signal?: AbortSignal) => {
    try {
      const response = await fetch('/dsh-tts-api/breeze-status', {
        signal,
      });
      const value = (await response.json()) as BreezeStatus & {
        error?: string;
      };
      if (!response.ok)
        throw new Error(hostErrText(value) || `HTTP ${response.status}`);
      if (signal?.aborted) return;
      setStatus(value);
      setError('');
      onStatus('ok');
    } catch (error) {
      if (signal?.aborted) return;
      setStatus(null);
      setError(error instanceof Error ? error.message : String(error));
      onStatus('fail');
    }
  };
  React.useEffect(() => {
    const controller = new AbortController();
    void pullHostBreeze(controller.signal).then(() =>
      refresh(controller.signal),
    );
    return () => controller.abort();
  }, []);
  const saveAddress = async () => {
    setBusy(true);
    try {
      const response = await fetch('/dsh-tts-api/breeze-config-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ breeze: { baseUrl: url.trim() } }),
      });
      const value = (await response.json()) as {
        error?: string;
        breeze: { baseUrl: string };
      };
      if (!response.ok)
        throw new Error(hostErrText(value) || `HTTP ${response.status}`);
      shared.breeze.baseUrl = value.breeze.baseUrl;
      saveSettings();
      notify();
      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const setText = (
    key: 'refAudio' | 'refText' | 'instruction',
    value: string,
  ) => {
    shared.breeze[key] = value;
    saveSettings();
    notify();
  };
  const numeric = (key: NumericKey, label: string, fallback?: number) => (
    <SettingsField label={label}>
      <input
        aria-label={label}
        className="dsh-tts-controls-input"
        type="number"
        step={key === 'cfgScale' ? '0.1' : '1'}
        min={key === 'maxTokens' ? 1 : undefined}
        value={shared.breeze[key] ?? ''}
        placeholder={
          fallback === undefined
            ? t('breeze.serverDefault')
            : String(fallback)
        }
        onChange={(event) => {
          shared.breeze[key] =
            event.target.value === ''
              ? null
              : Number(event.target.value);
          saveSettings();
          notify();
        }}
      />
    </SettingsField>
  );
  return (
    <ProviderPanel
      title="Breeze TTS 2"
      description={t('breeze.description')}
      status={shared.providerStatus.breeze || 'unset'}
    >
      <SettingsField label={t('field.baseUrl')}>
        <TextInput
          aria-label={t('field.baseUrl')}
          value={url}
          onChange={(value: string) => setUrl(value)}
          placeholder="http://127.0.0.1:7891"
        />
        <button
          className="dsh-tts-browse"
          disabled={busy}
          onClick={() => void saveAddress()}
        >
          {t('breeze.saveAddress')}
        </button>
      </SettingsField>
      {status ? (
        <div className="dsh-tts-note">
          {t('breeze.model')}：{status.model} ·{' '}
          {status.busy ? t('breeze.busy') : t('breeze.ready')} ·{' '}
          {t('breeze.reference')}：
          {status.defaults.has_reference
            ? t('breeze.configured')
            : t('breeze.voiceDesign')}
        </div>
      ) : null}
      {error ? <div className="dsh-tts-error">{error}</div> : null}
      <div className="dsh-tts-note">{t('breeze.optionalOverrides')}</div>
      <SettingsField label={t('breeze.refAudio')}>
        <TextInput
          aria-label={t('breeze.refAudio')}
          value={shared.breeze.refAudio}
          onChange={(value: string) => setText('refAudio', value)}
          placeholder={t('breeze.refAudioHint')}
        />
      </SettingsField>
      <SettingsField label={t('breeze.refText')}>
        <TextInput
          aria-label={t('breeze.refText')}
          value={shared.breeze.refText}
          onChange={(value: string) => setText('refText', value)}
        />
      </SettingsField>
      <SettingsField label={t('breeze.instruction')}>
        <TextInput
          aria-label={t('breeze.instruction')}
          value={shared.breeze.instruction}
          onChange={(value: string) => setText('instruction', value)}
        />
      </SettingsField>
      {numeric('cfgScale', 'CFG', status?.defaults.cfg_scale)}
      {numeric('seed', t('breeze.seed'), status?.defaults.seed)}
      {numeric(
        'maxTokens',
        t('breeze.maxTokens'),
        status?.defaults.max_tokens,
      )}
      <div className="dsh-tts-note">{t('breeze.previewHint')}</div>
    </ProviderPanel>
  );
}
