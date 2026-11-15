// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
import DiagnosticOkGlyph from './icons/diagnostic-ok.svg?react';
import DiagnosticFailGlyph from './icons/diagnostic-fail.svg?react';
import DiagnosticWarnGlyph from './icons/diagnostic-warn.svg?react';
import DiagnosticSkipGlyph from './icons/diagnostic-skip.svg?react';
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import { BreezePanel } from './breeze-panel.js';
import { BrowserSpeechPanel } from './browser-panel.js';
import { speakText, stopSpeaking } from './audio.js';
import { CLIENT_BUILD } from './build.js';
import { hostErrText, t, useI18n } from './i18n.js';
import { PlayIcon, SpinnerIcon } from './icons.js';
import {
  PREPROCESS_MAX_RULES,
  applyPreprocess,
  compilePreprocessRule,
  plainText,
} from './preprocess.js';
import { slots } from './runtime.js';
import {
  CLOUD_VOICES,
  GSV_ADV_DEFAULTS,
  GSV_DEFAULTS,
  GSV_LANGS,
  GSV_MEDIA_TYPES,
  GSV_PROMPT_LANGS,
  GSV_SPLIT_METHODS,
  HOST_COSY_KEYS,
  HOST_GSV_KEYS,
  HOST_INDEX_KEYS,
  pushHostCosy,
  pushHostGsv,
  pushHostIndex,
  refreshCloudConfig,
  resetSettings,
  saveSettings,
} from './settings.js';
import { shared } from './state.js';
import { notify, useSharedForce } from './subscription.js';
import { showToast } from './toast.js';
import {
  AUDIO_UPLOAD_EXTS,
  ProviderPanel,
  SettingsField,
  StatusDot,
  TextInput,
  TtsSelect,
  TtsRange,
  TtsSwitch,
  UploadZone,
  providerStatusFromChecks,
  providerStatusKey,
  switchRow,
} from './widgets.js';

// ---------- 3) settings.plugins.tab: voice settings panel ----------
function voices() {
  return [
    ['zh-CN-XiaoxuanNeural', t('voice.xiaoxuan')],
    ['zh-CN-XiaoyiNeural', t('voice.xiaoyi')],
    ['zh-CN-YunxiNeural', t('voice.yunxi')],
    ['zh-CN-YunyangNeural', t('voice.yunyang')],
    ['zh-CN-XiaoxiaoNeural', t('voice.xiaoxiao')],
    ['zh-CN-YunjianNeural', t('voice.yunjian')],
    ['zh-CN-YunxiaNeural', t('voice.yunxia')],
    ['zh-CN-liaoning-XiaobeiNeural', t('voice.xiaobei')],
    ['zh-CN-shaanxi-XiaoniNeural', t('voice.xiaoni')],
    ['zh-TW-HsiaoChenNeural', t('voice.hsiaochen')],
    ['zh-TW-HsiaoYuNeural', t('voice.hsiaoyu')],
    ['zh-TW-YunJheNeural', t('voice.yunjhe')],
    ['zh-HK-HiuGaaiNeural', t('voice.hiugaai')],
    ['zh-HK-HiuMaanNeural', t('voice.hiumaan')],
    ['zh-HK-WanLungNeural', t('voice.wanlung')],
    ['en-US-AriaNeural', 'Aria（en-US-AriaNeural）'],
    ['en-US-JennyNeural', 'Jenny（en-US-JennyNeural）'],
    ['en-US-GuyNeural', 'Guy（en-US-GuyNeural）'],
    ['en-GB-SoniaNeural', 'Sonia（en-GB-SoniaNeural）'],
    ['ja-JP-NanamiNeural', t('voice.nanami')],
    ['ko-KR-SunHiNeural', 'SunHi（ko-KR-SunHiNeural）'],
    ['fr-FR-DeniseNeural', 'Denise（fr-FR-DeniseNeural）'],
    ['ru-RU-SvetlanaNeural', t('voice.svetlana')],
    ['ru-RU-DmitryNeural', t('voice.dmitry')],
  ];
}

export function VoiceSettingsPanel() {
  useI18n();
  useSharedForce();
  const [voice, setVoice] = React.useState(shared.voice);
  const [preview, setPreview] = React.useState(t('preview.defaultText'));
  const [playingText, setPlayingText] = React.useState(null);
  const [error, setError] = React.useState(null);
  // Re-render hook for the preprocessing rules list (issue #6): the
  // rules live on `shared`, so edits bump this counter to repaint.
  const [, setPrepTick] = React.useState(0);
  const repaintPrep = () => setPrepTick((n) => n + 1);
  const errorTimer = React.useRef(null);
  const resetTimer = React.useRef(null);
  const isPreviewPlaying =
    shared.speaking && !!playingText && shared.currentText === playingText;
  React.useEffect(() => {
    if (!shared.speaking) setPlayingText(null);
  }, [shared.speaking]);
  const changeVoice = (v) => {
    const next = typeof v === 'string' ? v : v.target.value;
    shared.voice = next;
    saveSettings();
    setVoice(next);
  };
  const [resetMsg, setResetMsg] = React.useState(null);
  const onResetSettings = () => {
    stopSpeaking();
    resetSettings();
    setVoice(shared.voice);
    setProvider(shared.provider);
    showError(null);
    setResetMsg(t('settings.resetDone'));
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setResetMsg(null), 3000);
  };
  const showError = (msg) => {
    if (errorTimer.current) {
      clearTimeout(errorTimer.current);
      errorTimer.current = null;
    }
    setError(msg);
    if (msg) {
      errorTimer.current = setTimeout(() => {
        setError(null);
        errorTimer.current = null;
      }, 5000);
    }
  };
  const onPreview = () => {
    const target = plainText(preview);
    if (!target) {
      showError(t('preview.emptyError'));
      return;
    }
    if (isPreviewPlaying) {
      stopSpeaking();
      setPlayingText(null);
      return;
    }
    showError(null);
    setPlayingText(target);
    // speakText already reports every real failure through onError with
    // the raw message (or voice.removed); the returned promise only
    // resets the preview state here (avoiding double-display).
    speakText(target, 'manual', (msg) =>
      showError(t('synthFail') + msg),
    ).then((r) => {
      if (r && !r.ok) setPlayingText(null);
    });
  };
  const voiceOptions = voices()
    .filter((v) => !shared.removedVoices.has(v[0]))
    .map((v) => [v[0], v[1]]);
  const [provider, setProvider] = React.useState(shared.provider);
  const [dragOverProvider, setDragOverProvider] = React.useState(false);
  const changeProvider = (v) => {
    stopSpeaking();
    const next = typeof v === 'string' ? v : v.target.value;
    shared.provider = next;
    saveSettings();
    setProvider(next);
  };
  const setProsody = (key, value) => {
    shared.prosody[key] = value;
    saveSettings();
    notify();
  };
  // ---- 本地 Index-TTS2（参考音频音色）----
  const [, setIndexTick] = React.useState(0);
  const setIndex = (key, value) => {
    shared.index[key] = value;
    saveSettings();
    if (HOST_INDEX_KEYS.indexOf(key) >= 0) {
      const patch = {} as Record<string, any>;
      patch[key] = value;
      pushHostIndex(patch);
    }
    setIndexTick((n) => n + 1);
  };
  const [indexVoices, setIndexVoices] = React.useState({
    loading: false,
    error: null,
    list: [],
  });
  const refreshIndexVoices = async () => {
    setIndexVoices({ loading: true, error: null, list: [] });
    try {
      const r = await fetch(
        '/dsh-tts-api/index-voices?baseUrl=' +
          encodeURIComponent(shared.index.baseUrl),
      );
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      const list = Array.isArray(data.voices) ? data.voices : [];
      setIndexVoices({ loading: false, error: null, list });
      // auto-select the first voice when nothing is chosen yet
      if (!shared.index.voice && list.length) setIndex('voice', list[0]);
      else setIndexTick((n) => n + 1);
    } catch (e) {
      setIndexVoices({
        loading: false,
        error: t('index.voices.fail') + String((e && e.message) || e),
        list: [],
      });
    }
  };
  const [indexUpload, setIndexUpload] = React.useState(null); // { busy, error, ok }
  const uploadIndexVoice = async (file) => {
    if (!file) return;
    setIndexUpload({ busy: true, error: null, ok: null });
    try {
      const buf = await file.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(buf);
      const CHUNK = 32768;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode.apply(
          null,
          bytes.subarray(i, i + CHUNK),
        );
      }
      const r = await fetch('/dsh-tts-api/index-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: shared.index.baseUrl,
          filename: file.name,
          audioBase64: btoa(binary),
        }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      const name = data.filename || file.name;
      setIndexUpload({
        busy: false,
        error: null,
        ok: t('index.upload.ok') + name,
      });
      await refreshIndexVoices();
      if (name) setIndex('voice', name);
    } catch (e) {
      setIndexUpload({
        busy: false,
        error: t('index.upload.fail') + String((e && e.message) || e),
        ok: null,
      });
    }
  };
  // entering the Index-TTS2 provider auto-loads the voice list once
  React.useEffect(() => {
    if (
      provider === 'index-tts2' &&
      !indexVoices.loading &&
      !indexVoices.list.length &&
      !indexVoices.error
    ) {
      refreshIndexVoices();
    }
  }, [provider]);
  // ---- provider status dots: light probe when changing Host providers ----
  // Connectivity only (no synthesis) — a status summary must never spend
  // GPU seconds or play audio just to paint five dots.
  const [providerStatus, setProviderStatus] = React.useState(
    shared.providerStatus,
  );
  const applyStatusFromChecks = (checks) => {
    shared.providerStatus = providerStatusFromChecks(checks);
    setProviderStatus(shared.providerStatus);
  };
  React.useEffect(() => {
    if (provider === 'browser') return;
    let dead = false;
    (async () => {
      try {
        const r = await fetch('/dsh-tts-api/diagnose', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            probe: 'light',
            indexBaseUrl: shared.index.baseUrl,
            cosyBaseUrl: shared.cosy.baseUrl,
            breezeActive: shared.provider === 'breeze' ? '1' : '',
            breezeBaseUrl: shared.breeze.baseUrl,
            gsvActive: shared.provider === 'gpt-sovits' ? '1' : '',
            gsvBaseUrl: shared.gsv.baseUrl,
          }),
        });
        const d = await r.json().catch(() => null);
        if (!dead && d && d.checks) applyStatusFromChecks(d.checks);
      } catch (e) {
        /* dots stay "unset" until a diagnostics run */
      }
    })();
    return () => {
      dead = true;
    };
  }, [provider]);
  // ---- 本地 CosyVoice（提示音频克隆）----
  const [, setCosyTick] = React.useState(0);
  const setCosy = (key, value) => {
    shared.cosy[key] = value;
    saveSettings();
    if (HOST_COSY_KEYS.indexOf(key) >= 0) {
      const patch = {} as Record<string, any>;
      patch[key] = value;
      pushHostCosy(patch);
    }
    setCosyTick((n) => n + 1);
  };
  const [cosyVoices, setCosyVoices] = React.useState({
    loading: false,
    error: null,
    list: [],
  });
  const refreshCosyVoices = async () => {
    setCosyVoices({ loading: true, error: null, list: [] });
    try {
      const r = await fetch(
        '/dsh-tts-api/cosy-voices?baseUrl=' +
          encodeURIComponent(shared.cosy.baseUrl),
      );
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      const list = Array.isArray(data.voices) ? data.voices : [];
      setCosyVoices({ loading: false, error: null, list });
      // auto-select the first voice when nothing is chosen yet
      if (!shared.cosy.voice && list.length) setCosy('voice', list[0]);
      else setCosyTick((n) => n + 1);
    } catch (e) {
      setCosyVoices({
        loading: false,
        error: t('cosy.voices.fail') + String((e && e.message) || e),
        list: [],
      });
    }
  };
  const [cosyUpload, setCosyUpload] = React.useState(null); // { busy, error, ok }
  const uploadCosyVoice = async (file) => {
    if (!file) return;
    setCosyUpload({ busy: true, error: null, ok: null });
    try {
      const buf = await file.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(buf);
      const CHUNK = 32768;
      for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode.apply(
          null,
          bytes.subarray(i, i + CHUNK),
        );
      }
      const r = await fetch('/dsh-tts-api/cosy-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: shared.cosy.baseUrl,
          filename: file.name,
          audioBase64: btoa(binary),
        }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      const name = data.filename || file.name;
      setCosyUpload({
        busy: false,
        error: null,
        ok: t('cosy.upload.ok') + name,
      });
      await refreshCosyVoices();
      if (name) setCosy('voice', name);
    } catch (e) {
      setCosyUpload({
        busy: false,
        error: t('cosy.upload.fail') + String((e && e.message) || e),
        ok: null,
      });
    }
  };
  // entering the CosyVoice provider auto-loads the voice list once
  React.useEffect(() => {
    if (
      provider === 'cosyvoice' &&
      !cosyVoices.loading &&
      !cosyVoices.list.length &&
      !cosyVoices.error
    ) {
      refreshCosyVoices();
    }
  }, [provider]);
  // ---- 本地 GPT-SoVITS（api_v2.py /tts 原生接口）----
  const [, setGsvTick] = React.useState(0);
  const setGsv = (key, value) => {
    shared.gsv[key] = value;
    saveSettings();
    if (HOST_GSV_KEYS.indexOf(key) >= 0) {
      const patch = {} as Record<string, any>;
      patch[key] = value;
      pushHostGsv(patch);
    }
    setGsvTick((n) => n + 1);
  };
  const [gsvTest, setGsvTest] = React.useState({
    busy: false,
    ok: null,
    error: null,
  });
  // One-shot probe against the values currently in the form. The shared
  // diagnosis below covers the same chain too, but a single button next
  // to the fields is what users actually try first when nothing plays.
  const testGsv = async () => {
    setGsvTest({ busy: true, ok: null, error: null });
    try {
      const r = await fetch('/dsh-tts-api/gsv-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ custom: Object.assign({}, shared.gsv) }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || d.error) {
        throw new Error(hostErrText(d) || 'HTTP ' + r.status);
      }
      setGsvTest({
        busy: false,
        ok: t('gsv.test.ok')
          .replace('{ms}', d.ms)
          .replace('{bytes}', d.bytes),
        error: null,
      });
    } catch (e) {
      setGsvTest({
        busy: false,
        ok: null,
        error: t('gsv.test.fail') + String((e && e.message) || e),
      });
    }
  };
  // ---- Google Cloud TTS（付费在线音色）----
  const [, setCloudTick] = React.useState(0);
  const setCloud = (key, value) => {
    shared.cloud[key] = value;
    saveSettings();
    setCloudTick((n) => n + 1);
  };
  // Key input is write-only local state (never saved, never from Host).
  const [cloudKey, setCloudKey] = React.useState('');
  const [cloudProject, setCloudProject] = React.useState(null); // null = not loaded yet
  const [cloudSave, setCloudSave] = React.useState(null); // { busy, ok, error }
  const [cloudTest, setCloudTest] = React.useState(null); // { busy, ok, error }
  const [cloudUsage, setCloudUsage] = React.useState(null); // { loading, error, month, tiers } | null
  // entering the Cloud provider pulls key-status + usage once
  React.useEffect(() => {
    if (provider === 'google-cloud-tts') {
      refreshCloudConfig();
      refreshCloudUsage();
    }
  }, [provider]);
  // keep the Project ID input in sync with the Host value once loaded
  React.useEffect(() => {
    if (
      cloudProject === null &&
      shared.cloudHost &&
      typeof shared.cloudHost.projectId === 'string'
    ) {
      setCloudProject(shared.cloudHost.projectId);
    }
  });
  const refreshCloudUsage = async () => {
    setCloudUsage({ loading: true, error: null, month: '', tiers: null });
    try {
      const r = await fetch('/dsh-tts-api/cloud-usage');
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      setCloudUsage({
        loading: false,
        error: null,
        month: data.month || '',
        tiers: data.tiers || null,
      });
    } catch (e) {
      setCloudUsage({
        loading: false,
        error: String((e && e.message) || e),
        month: '',
        tiers: null,
      });
    }
  };
  const saveCloudConfig = async () => {
    const patch = {} as Record<string, any>;
    if (cloudKey.trim() !== '') patch.apiKey = cloudKey.trim();
    if (cloudProject !== null) patch.projectId = cloudProject.trim();
    if (!patch.apiKey && cloudProject === null) return;
    setCloudSave({ busy: true, ok: null, error: null });
    try {
      const r = await fetch('/dsh-tts-api/cloud-config-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cloud: patch }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      setCloudKey('');
      refreshCloudConfig();
      refreshCloudUsage();
      setCloudSave({ busy: false, ok: t('cloud.saved'), error: null });
    } catch (e) {
      setCloudSave({
        busy: false,
        ok: null,
        error: String((e && e.message) || e),
      });
    }
  };
  const clearCloudKey = async () => {
    if (
      !window.confirm(
        t('cloud.confirmClear.lead') + t('cloud.confirmClear.tail'),
      )
    )
      return;
    setCloudSave({ busy: true, ok: null, error: null });
    try {
      const r = await fetch('/dsh-tts-api/cloud-config-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cloud: { apiKey: '' } }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      setCloudKey('');
      refreshCloudConfig();
      setCloudSave({ busy: false, ok: t('cloud.cleared'), error: null });
    } catch (e) {
      setCloudSave({
        busy: false,
        ok: null,
        error: String((e && e.message) || e),
      });
    }
  };
  const testCloudKey = async () => {
    setCloudTest({ busy: true, ok: null, error: null });
    try {
      const r = await fetch('/dsh-tts-api/cloud-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: shared.cloud.voice || 'cmn-CN-Wavenet-A',
        }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok || !data || data.error) {
        throw new Error(hostErrText(data) || 'HTTP ' + r.status);
      }
      refreshCloudUsage();
      setCloudTest({ busy: false, ok: t('cloud.test.ok'), error: null });
    } catch (e) {
      setCloudTest({
        busy: false,
        ok: null,
        error: String((e && e.message) || e),
      });
    }
  };
  // ---- 一键诊断（Edge 合成 / Index-TTS2 服务）----
  const [diag, setDiag] = React.useState(null); // { running, checks, error, recent, worker, plugin, activeJobs }
  const runDiagnose = async () => {
    setDiag({
      running: true,
      checks: null,
      error: null,
      recent: [],
      worker: null,
      plugin: null,
      activeJobs: [],
    });
    try {
      const r = await fetch('/dsh-tts-api/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          indexBaseUrl: shared.index.baseUrl,
          cosyBaseUrl: shared.cosy.baseUrl,
          cloudProbe: shared.provider === 'google-cloud-tts' ? '1' : '',
          cloudVoice: shared.cloud.voice || '',
          // GPT-SoVITS: only probed when it is the active provider,
          // otherwise an unused default :9880 would sit red for
          // everyone using Edge (same rule as the Cloud check).
          breezeActive: shared.provider === 'breeze' ? '1' : '',
          breezeBaseUrl: shared.breeze.baseUrl,
          gsvActive: shared.provider === 'gpt-sovits' ? '1' : '',
          gsvBaseUrl: shared.gsv.baseUrl,
          gsvRefAudio: shared.gsv.refAudio,
          gsvPromptText: shared.gsv.promptText,
          gsvPromptLang: shared.gsv.promptLang,
          gsvTextLang: shared.gsv.textLang,
          gsvMediaType: shared.gsv.mediaType,
          gsvSpeed: shared.gsv.speed,
          gsvSplitMethod: shared.gsv.splitMethod,
          gsvExtraBody: shared.gsv.extraBody,
        }),
      });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d || d.error) {
        if (d && d.error) throw new Error(hostErrText(d));
        if (r.status === 405 || r.status === 404)
          throw new Error(
            t('diag.httpUnavailable') +
              r.status +
              t('diag.httpUnavailable.tail'),
          );
        throw new Error(
          t('diag.httpFail') + r.status + t('diag.httpFail.tail'),
        );
      }
      setDiag({
        running: false,
        checks: d.checks || [],
        error: null,
        recent: d.recent || [],
        worker: d.worker || null,
        plugin: d.plugin || null,
        activeJobs: d.activeJobs || [],
      });
      applyStatusFromChecks(d.checks || []);
      return d;
    } catch (e) {
      setDiag({
        running: false,
        checks: null,
        error: String((e && e.message) || e),
        recent: [],
        worker: null,
        plugin: null,
        activeJobs: [],
      });
      return null;
    }
  };
  // ---- 导出诊断日志（JSON 文件，AI/开发者可直接用）----
  // Client-side mirror of the Host classifyHostError (same kind codes,
  // same order — keep in sync). Codes only, no UI strings.
  const classifyDiagError = (msg) => {
    const s = String(msg || '');
    if (/1007|unsupported voice|voice\.removed/i.test(s)) return 'voice';
    if (/403|401|Sec-MS-GEC/i.test(s)) return 'auth';
    if (/abort-timeout|synthTimeout|timeout|超时/i.test(s))
      return 'timeout';
    if (
      /1006|websocket|closed early|closed code|reset|fetch failed|network|load failed|decode/i.test(
        s,
      )
    )
      return 'network';
    if (/chunk|prewarm|stall/i.test(s)) return 'chunk';
    return 'unknown';
  };
  // Build the export object (JSON-serializable, no message text, no keys).
  const buildDiagExport = (payload) => {
    const hostRecent = ((payload && payload.recent) || []).map((e) => ({
      at: new Date(e.at).toISOString(),
      source: 'host',
      kind: e.kind || classifyDiagError(e.error),
      provider: e.provider,
      voice: e.voice,
      textLen: e.textLen,
      stage: e.stage || '',
      ms: e.ms,
      // job-summary entries (stage "job") carry counts, not errors.
      total: e.total,
      served: e.served,
      skipped: e.skipped,
      error: e.error || '',
    }));
    const clientRecent = shared.diagLog.map((e) => {
      if (e.kind === 'speak') {
        return {
          at: new Date(e.at).toISOString(),
          source: 'client',
          event: 'speak',
          kind: e.ok ? 'speak-ok' : classifyDiagError(e.error),
          provider: e.provider,
          voice: e.voice,
          textLen: Number(e.textLen),
          ms: e.ms,
          cached: !!e.cached,
          error: e.ok ? '' : e.error || '',
        };
      }
      return {
        at: new Date(e.at).toISOString(),
        source: 'client',
        event: 'toast',
        kind: e.kind || 'toast',
        error: e.text || '',
      };
    });
    const byKind = {} as Record<string, any>;
    const countKind = (k) => {
      if (k && k !== 'info') byKind[k] = (byKind[k] || 0) + 1;
    };
    for (const e of hostRecent) countKind(e.kind || 'unknown');
    for (const e of clientRecent) {
      if (e.event === 'speak') {
        if (e.kind !== 'speak-ok') countKind(e.kind);
      } else countKind(e.kind);
    }
    const speaks = clientRecent.filter((e) => e.event === 'speak');
    const speakAttempts = speaks.length;
    return {
      tool: 'dsh-tts-diag',
      exportedAt: new Date().toISOString(),
      ua: (() => {
        try {
          return navigator.userAgent;
        } catch (e) {
          return '';
        }
      })(),
      plugin: (payload && payload.plugin) || null,
      // Build tags pin down WHICH code produced the log: package
      // versions only move on releases, so two different builds are
      // otherwise indistinguishable (exactly what stalled the 1/3/2
      // swap triage — the failing runs predated the fix).
      clientBuild: CLIENT_BUILD,
      hostBuild: (payload && payload.hostBuild) || null,
      // True when the Host predates the extended diagnose response
      // (plugin updated but dsh web not restarted): checks are valid,
      // but worker/recent/plugin are missing — re-run after a restart.
      hostStale: !!(payload && payload.hostStale),
      worker: (payload && payload.worker) || null,
      settings: {
        provider: shared.provider,
        voice: shared.voice,
        prosody: {
          rate: shared.prosody.rate,
          pitch: shared.prosody.pitch,
          volume: shared.prosody.volume,
        },
        indexBaseUrl: shared.index.baseUrl,
        indexVoice: shared.index.voice || '',
        cosyBaseUrl: shared.cosy.baseUrl,
        cosyVoice: shared.cosy.voice || '',
        cosyPromptLen: String(shared.cosy.promptText || '').length,
        cloudVoice: shared.cloud.voice || '',
        cloudApiKeySet: !!shared.cloudHost.apiKeySet,
      },
      playback: {
        speaking: !!shared.speaking,
        jobId: shared.currentJobId || null,
        chunkProgress: shared.chunkProgress,
        stalling: !!shared.stalling,
      },
      activeJobs: (payload && payload.activeJobs) || [],
      checks: ((payload && payload.checks) || []).map((c) => ({
        id: c.id || '',
        name: c.name,
        ok: !!c.ok,
        cls: c.cls || '',
        detail: c.detail || '',
      })),
      summary: {
        hostErrors: hostRecent.length,
        clientEvents: clientRecent.length,
        speakAttempts,
        speakFails: speaks.filter((e) => e.kind !== 'speak-ok').length,
        cachedHits: speaks.filter((e) => e.kind === 'speak-ok' && e.cached)
          .length,
        byKind,
      },
      hostRecent,
      clientRecent,
    };
  };
  const exportDiagLog = async () => {
    try {
      // Always a fresh run: reusing cached checks risks exporting a stale
      // state (e.g. plugin/worker null from before a dsh restart), which
      // is indistinguishable from a stale Host in the log.
      const payload = await runDiagnose();
      if (!payload || !payload.checks)
        throw new Error(t('diag.fail') + ((diag && diag.error) || '?'));
      payload.hostStale = !(payload.plugin && payload.worker);
      const text = JSON.stringify(buildDiagExport(payload), null, 2);
      const stamp = new Date()
        .toISOString()
        .slice(0, 19)
        .replace(/[-:T]/g, '');
      const filename = 'dsh-tts-diag-' + stamp + '.json';
      let done = false;
      try {
        // BOM first: without it, Windows Notepad opens the file as GBK
        // on Chinese systems and all CJK comes out mojibake (seen live).
        const blob = new Blob(['\uFEFF' + text], {
          type: 'application/json;charset=utf-8',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        done = true;
      } catch (e) {
        /* fall through to clipboard */
      }
      if (!done) {
        await navigator.clipboard.writeText(text);
        done = true;
      }
      if (!done) throw new Error(t('diag.exportFail'));
      showToast(t('diag.exported'), 'ok');
    } catch (e) {
      showToast(String((e && e.message) || e), 'error');
    }
  };
  // ---- 一键复制诊断报告（纯文本，贴 issue 用）----
  // 与「导出诊断日志」(JSON，给 AI/开发者) 互补：这里是人读版，
  // 把版本号 + 逐项检查 + 在途任务压成一段纯文本，报 issue 时直接粘贴。
  const buildDiagText = (d) => {
    const L = [];
    L.push(t('diag.reportTitle'));
    L.push(t('diag.reportAt') + ' ' + new Date().toLocaleString());
    L.push('');
    L.push(t('diag.reportVersions'));
    L.push(t('diag.reportClientBuild') + ' ' + CLIENT_BUILD);
    L.push(
      t('diag.reportPlugin') +
        ' ' +
        ((d && d.plugin) || t('diag.reportUnknown')),
    );
    L.push(
      t('diag.reportWorker') +
        ' ' +
        ((d && d.worker) || t('diag.reportUnknown')),
    );
    L.push('');
    if (d && d.error) {
      L.push(t('diag.reportError') + ' ' + d.error);
      L.push('');
    }
    const checks = (d && d.checks) || [];
    L.push(t('diag.reportChecks'));
    if (!checks.length) {
      L.push(t('diag.reportNoResult'));
    } else {
      checks.forEach((c) => {
        const st = c.ok
          ? 'OK'
          : c.cls === 'warn'
            ? 'WARN'
            : c.cls === 'skip'
              ? 'SKIP'
              : 'FAIL';
        L.push(
          '  [' + st + '] ' + c.name + (c.detail ? ' — ' + c.detail : ''),
        );
      });
    }
    const jobs = (d && d.activeJobs) || [];
    L.push('');
    L.push(t('diag.reportJobs') + ' ' + jobs.length);
    jobs.forEach((j, i) => {
      const bits = [
        j.provider || '?',
        j.voice || '',
        typeof j.progress === 'number' ? j.progress + '%' : '',
      ].filter(Boolean);
      L.push('  ' + (i + 1) + '. ' + bits.join(' · '));
    });
    return L.join('\n');
  };
  const copyDiagReport = async () => {
    if (!diag || !diag.checks) {
      showToast(t('diag.copyNoResult'), 'warn');
      return;
    }
    const text = buildDiagText(diag);
    const write = async () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('no clipboard api');
      }
    };
    try {
      await write();
      showToast(t('diag.copied'), 'ok');
    } catch (e) {
      // 回退：textarea + execCommand（非安全上下文 / 旧内核）
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.className = 'dsh-tts-clipboard';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        if (!ok) throw new Error('execCommand failed');
        showToast(t('diag.copied'), 'ok');
      } catch (e2) {
        showToast(
          t('diag.copyFail') + String((e2 && e2.message) || e2),
          'error',
        );
      }
    }
  };
  // One 16px glyph per state, drawn as a ring + stroke so the rows read
  // like the shell's list items instead of ASCII check marks.
  const diagIcon = (c) => {
    const kind = c.ok
      ? 'ok'
      : c.cls === 'warn'
        ? 'warn'
        : c.cls === 'skip'
          ? 'skip'
          : 'fail';
    const DiagnosticIcon = { ok: DiagnosticOkGlyph, fail: DiagnosticFailGlyph, warn: DiagnosticWarnGlyph, skip: DiagnosticSkipGlyph }[kind];
    return (
      <DiagnosticIcon />
    );
  };
  // Split a host detail string into state / inline meta / actionable hint.
  // "无法连接（http://…）——请先启动…" → main=无法连接, meta=url, hint=请先启动…
  const diagSplit = (detail) => {
    const s = String(detail || '').trim();
    let head = s;
    let hint = '';
    const dash = s.indexOf('——');
    if (dash >= 0) {
      head = s.slice(0, dash).trim();
      hint = s.slice(dash + 2).trim();
    }
    let meta = '';
    const m = head.match(/^(.*?)（([^（）]*)）$/);
    if (m) {
      head = m[1].trim();
      meta = m[2].trim();
    }
    if (head.indexOf(' · ') > 0) {
      const seg = head.split(' · ');
      head = seg[0].trim();
      meta = seg.slice(1).join(' · ') + (meta ? ' · ' + meta : '');
    }
    return { main: head, meta, hint };
  };
  const diagRow = (c) => {
    const parts = diagSplit(c.detail);
    // Short metadata stays on the state line; anything longer drops to a
    // second line so it cannot squeeze the check name.
    const inline = parts.meta && parts.meta.length <= 16 ? parts.meta : '';
    const moved = parts.meta && !inline ? parts.meta : '';
    const hint = [moved, parts.hint].filter(Boolean).join(' · ');
    const kind = c.ok
      ? 'ok'
      : c.cls === 'warn'
        ? 'warn'
        : c.cls === 'skip'
          ? 'skip'
          : 'fail';
    return (
      <div className="dsh-tts-diag-row" data-cls={kind}>
        <span className="dsh-tts-diag-mark">{diagIcon(c)}</span>
        <span className="dsh-tts-diag-name">{c.name}</span>
        <span className="dsh-tts-diag-state">
          {inline ? parts.main + ' · ' + inline : parts.main}
        </span>
        {hint ? <span className="dsh-tts-diag-hint">{hint}</span> : null}
      </div>
    );
  };
  const diagModule = () => (
    <div className="dsh-tts-module dsh-tts-module-stack">
      <div className="dsh-tts-module-info">
        <div className="dsh-tts-module-title">{t('diag.title')}</div>
        <div className="dsh-tts-module-desc">{t('diag.desc')}</div>
      </div>
      <div className="dsh-tts-preview-row">
        <button
          type="button"
          className="dsh-tts-browse"
          onClick={runDiagnose}
          disabled={!!diag && diag.running}
        >
          {diag && diag.running ? t('diag.running') : t('diag.run')}
        </button>
        <button
          type="button"
          className="dsh-tts-browse"
          onClick={exportDiagLog}
          disabled={!!diag && diag.running}
        >
          {t('diag.exportLog')}
        </button>
        <button
          type="button"
          className="dsh-tts-browse"
          onClick={copyDiagReport}
          disabled={!diag || !diag.checks || diag.running}
        >
          {t('diag.copy')}
        </button>
      </div>
      {diag && diag.checks ? (
        <div className="dsh-tts-diag">{diag.checks.map(diagRow)}</div>
      ) : null}
      {diag && diag.error ? (
        <div className="dsh-tts-error">{t('diag.fail') + diag.error}</div>
      ) : null}
    </div>
  );
  const helpFold = (...body) => (
    <details className="dsh-tts-help">
      <summary>{t('help.setup')}</summary>
      <div className="dsh-tts-help-body">{React.Children.toArray(body)}</div>
    </details>
  );
  const field = (label, control, note, tag) => (
    <SettingsField label={label} note={note} required={tag === 'req'}>
      {control}
    </SettingsField>
  );
  // A single slider shape for every provider. Cloud / CosyVoice /
  // Index-TTS2 / GPT-SoVITS render the same DOM so the CSS and the live
  // audit have one source of truth. Native range + accent-color is the
  // project's own control -- @deepseek-ai ships no Slider primitive.
  const rangeControl = (value, onChange, min, max, step, fmt) => (
    <TtsRange value={value} onChange={onChange} min={min} max={max} step={step} format={fmt} />
  );
  const slider = (key, min, max, step, fmt) =>
    rangeControl(
      shared.prosody[key],
      (v) => setProsody(key, v),
      min,
      max,
      step,
      fmt,
    );

  const pctFmt = (v) => Math.round(v * 100) + '%';
  const pct100Fmt = (v) =>
    v === 0 ? t('value.default') : (v > 0 ? '+' : '') + v + '%';
  const indexTextIn = (key, placeholder) => (
    <TextInput
      value={shared.index[key]}
      placeholder={placeholder}
      onChange={(v) => setIndex(key, v)}
    />
  );
  const cosyTextIn = (key, placeholder) => (
    <TextInput
      value={shared.cosy[key]}
      placeholder={placeholder}
      onChange={(v) => setCosy(key, v)}
    />
  );
  const cosyNum = (key, step, min) => (
    <input
      className="dsh-tts-controls-input dsh-tts-controls-input-num"
      type="number"
      step={step}
      min={min}
      value={shared.cosy[key]}
      onChange={(e) => setCosy(key, Number(e.target.value))}
    />
  );
  const cosySlider = (key, min, max, step, fmt) =>
    rangeControl(
      shared.cosy[key],
      (v) => setCosy(key, v),
      min,
      max,
      step,
      fmt,
    );

  const indexSel = (key, options) => (
    <TtsSelect
      value={shared.index[key]}
      options={options}
      onChange={(v) => setIndex(key, v)}
    />
  );
  const indexSelNum = (key, options) => (
    <TtsSelect
      value={shared.index[key]}
      options={options}
      onChange={(v) => setIndex(key, Number(v))}
    />
  );
  const indexSlider = (key, min, max, step, fmt) =>
    rangeControl(
      shared.index[key],
      (v) => setIndex(key, v),
      min,
      max,
      step,
      fmt,
    );

  const EMO_OPTIONS = [
    [0, t('index.emo.0')],
    [1, t('index.emo.1')],
    [2, t('index.emo.2')],
    [3, t('index.emo.3')],
  ];
  const soundFields = (
    <>
      <div className="dsh-tts-subheading">{t('section.voiceTuning')}</div>
      {field(
        t('field.rate'),
        slider('rate', -50, 50, 1, pct100Fmt),
        t('field.rate.tip'),
      )}
      {field(
        t('field.pitch'),
        slider('pitch', -50, 50, 1, pct100Fmt),
        t('field.pitch.tip'),
      )}
      {field(
        t('field.volume'),
        slider('volume', -50, 50, 1, pct100Fmt),
        t('field.volume.tip'),
      )}
    </>
  );
  const edgeSection = (
    <ProviderPanel title="Edge TTS" status={providerStatus.edge}>
      {field(
        t('field.voice'),
        <TtsSelect
          value={voice}
          options={voiceOptions}
          onChange={(value) => changeVoice(value)}
        />,
        t('field.voice.tip'),
      )}
      {soundFields}
    </ProviderPanel>
  );

  const indexSection = (
    <ProviderPanel
      title={t('section.index')}
      description={t('index.short')}
      status={providerStatus.index}
    >
      {helpFold(
        <div className="dsh-tts-onboard-desc">{t('index.desc')}</div>,
        <div className="dsh-tts-onboard-title">
          {t('index.onboard.title')}
        </div>,
        <div className="dsh-tts-onboard-desc">
          {t('index.onboard.desc')}
        </div>,
        <div className="dsh-tts-onboard-steps">
          {t('index.onboard.steps')}
        </div>,
        <button
          type="button"
          className="dsh-tts-browse"
          onClick={runDiagnose}
          disabled={(diag && diag.running) || undefined}
        >
          {t('diag.run')}
        </button>,
      )}
      {field(
        t('index.field.baseUrl'),
        indexTextIn('baseUrl', 'http://127.0.0.1:7880'),
        t('index.field.baseUrl.tip'),
      )}
      {field(
        t('index.field.voice'),
        <div className="dsh-tts-path">
          {indexVoices.list.length ? (
            <TtsSelect
              value={shared.index.voice}
              options={[['', '—']].concat(
                indexVoices.list.map((v) => [v, v]),
              )}
              onChange={(v) => setIndex('voice', v)}
            />
          ) : (
            indexTextIn('voice', 'xxx.wav')
          )}
          <button
            type="button"
            className="dsh-tts-browse"
            onClick={refreshIndexVoices}
            disabled={!!indexVoices.loading}
          >
            {indexVoices.loading
              ? t('index.refreshing')
              : t('index.refresh')}
          </button>
        </div>,
        indexVoices.error ? (
          <div className="dsh-tts-error">{indexVoices.error}</div>
        ) : !indexVoices.loading && !indexVoices.list.length ? (
          t('index.voices.none')
        ) : (
          t('index.field.voice.tip')
        ),
      )}
      {field(
        t('index.upload'),
        <UploadZone
          accept=".wav,.mp3,.flac,.m4a,.ogg,audio/*"
          busy={!!(indexUpload && indexUpload.busy)}
          busyText={t('index.uploading')}
          label={t('index.upload')}
          onFile={uploadIndexVoice}
        />,
        indexUpload && (indexUpload.error || indexUpload.ok) ? (
          <div
            className={
              indexUpload.error
                ? 'dsh-tts-error'
                : 'dsh-tts-compact-info dsh-tts-compact-ok'
            }
          >
            {indexUpload.error || indexUpload.ok}
          </div>
        ) : (
          t('index.upload.tip')
        ),
      )}
      {field(
        t('index.cleanText'),
        <TtsSwitch
          checked={!!shared.index.cleanText && !shared.rawMarkdown}
          disabled={!!shared.rawMarkdown}
          title={shared.rawMarkdown ? t('index.cleanText.raw') : undefined}
          label={t('index.cleanText')}
          onChange={(v) => setIndex('cleanText', v)}
        />,
        shared.rawMarkdown
          ? t('index.cleanText.raw')
          : t('index.cleanText.tip'),
      )}
      {field(
        t('index.emo.method'),
        indexSelNum('emoControlMethod', EMO_OPTIONS),
        t('index.emo.method.tip'),
      )}
      {shared.index.emoControlMethod === 1
        ? field(
            t('index.emo.ref'),
            indexTextIn('emoRefPath', 'emotion.wav'),
            t('index.emo.ref.tip'),
          )
        : null}
      {shared.index.emoControlMethod === 3
        ? field(
            t('index.emo.text'),
            indexTextIn('emoText', t('index.emo.text.tip')),
            t('index.emo.text.tip'),
          )
        : null}
      {field(
        t('index.emo.weight'),
        indexSlider('emoWeight', 0, 1, 0.05, pctFmt),
        t('index.emo.weight.tip'),
      )}
      {field(
        t('index.emo.random'),
        <TtsSwitch
          checked={!!shared.index.emoRandom}
          label={t('index.emo.random')}
          onChange={(v) => setIndex('emoRandom', v)}
        />,
        t('index.emo.random.tip'),
      )}
      <details className="dsh-tts-advanced">
        <summary>{t('section.advanced')}</summary>
        {field(
          t('index.field.maxSeg'),
          rangeControl(
            shared.index.maxTextTokensPerSegment,
            (v) => setIndex('maxTextTokensPerSegment', v),
            20,
            200,
            10,
            (v) => String(v),
          ),
          t('index.field.maxSeg.tip'),
        )}
        {field(
          t('index.field.temperature'),
          indexSlider('temperature', 0, 1.5, 0.05, (v) => String(v)),
          t('index.field.temperature.tip'),
        )}
        {field(
          t('index.field.topP'),
          indexSlider('topP', 0, 1, 0.05, pctFmt),
          t('index.field.topP.tip'),
        )}
      </details>
    </ProviderPanel>
  );

  const cosySection = (
    <ProviderPanel
      title={t('section.cosy')}
      description={t('cosy.short')}
      status={providerStatus.cosy}
    >
      {helpFold(
        <div className="dsh-tts-onboard-desc">{t('cosy.desc')}</div>,
        <div className="dsh-tts-onboard-title">
          {t('cosy.onboard.title')}
        </div>,
        <div className="dsh-tts-onboard-desc">
          {t('cosy.onboard.desc')}
        </div>,
        <div className="dsh-tts-onboard-steps">
          {t('cosy.onboard.steps')}
        </div>,
        <button
          type="button"
          className="dsh-tts-browse"
          onClick={runDiagnose}
          disabled={(diag && diag.running) || undefined}
        >
          {t('diag.run')}
        </button>,
      )}
      {field(
        t('cosy.field.baseUrl'),
        cosyTextIn('baseUrl', 'http://127.0.0.1:7890'),
        t('cosy.field.baseUrl.tip'),
      )}
      {field(
        t('cosy.field.voice'),
        <div className="dsh-tts-path">
          {cosyVoices.list.length ? (
            <TtsSelect
              value={shared.cosy.voice}
              options={[['', '—']].concat(
                cosyVoices.list.map((v) => [v, v]),
              )}
              onChange={(v) => setCosy('voice', v)}
            />
          ) : (
            cosyTextIn('voice', 'prompt.wav')
          )}
          <button
            type="button"
            className="dsh-tts-browse"
            onClick={refreshCosyVoices}
            disabled={!!cosyVoices.loading}
          >
            {cosyVoices.loading ? t('cosy.refreshing') : t('cosy.refresh')}
          </button>
        </div>,
        cosyVoices.error ? (
          <div className="dsh-tts-error">{cosyVoices.error}</div>
        ) : !cosyVoices.loading && !cosyVoices.list.length ? (
          t('cosy.voices.none')
        ) : (
          t('cosy.field.voice.tip')
        ),
      )}
      {field(
        t('cosy.upload'),
        <UploadZone
          accept=".wav,.mp3,.flac,.m4a,.ogg,audio/*"
          busy={!!(cosyUpload && cosyUpload.busy)}
          busyText={t('cosy.uploading')}
          label={t('cosy.upload')}
          onFile={uploadCosyVoice}
        />,
        cosyUpload && (cosyUpload.error || cosyUpload.ok) ? (
          <div
            className={
              cosyUpload.error
                ? 'dsh-tts-error'
                : 'dsh-tts-compact-info dsh-tts-compact-ok'
            }
          >
            {cosyUpload.error || cosyUpload.ok}
          </div>
        ) : (
          t('cosy.upload.tip')
        ),
      )}
      {field(
        t('cosy.field.speed'),
        cosySlider('speed', 0.5, 2.0, 0.1, (v) => String(v)),
        t('cosy.field.speed.tip'),
      )}
      {field(
        t('cosy.field.seed'),
        cosyNum('seed', 1, 0),
        t('cosy.field.seed.tip'),
      )}
      {field(
        t('cosy.field.promptText'),
        <textarea
          className="dsh-tts-controls-input"
          rows={3}
          value={shared.cosy.promptText}
          placeholder={t('cosy.field.promptText.placeholder')}
          onChange={(e) => setCosy('promptText', e.target.value)}
        />,
        t('cosy.field.promptText.tip'),
      )}
    </ProviderPanel>
  );

  // tag: "req" | "opt" — mark the required minority with a red asterisk
  // (GOV.UK / USWDS convention) instead of badging every optional field.
  // Advanced params are still carried by the host's extraBody JSON
  // string, but the panel exposes ONE control per native /tts field.
  // Unknown keys from an older hand-written JSON survive every edit.
  const gsvAdvObj = () => {
    try {
      const v = JSON.parse(shared.gsv.extraBody || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) {
      return {};
    }
  };
  const setGsvAdv = (nativeKey, value) => {
    const o = gsvAdvObj();
    o[nativeKey] = value;
    setGsv('extraBody', JSON.stringify(o));
  };
  const gsvAdvVal = (nativeKey, def) => {
    const v = gsvAdvObj()[nativeKey];
    return typeof v === 'number' && Number.isFinite(v) ? v : def;
  };
  const gsvAdvBool = (nativeKey, def) => {
    const v = gsvAdvObj()[nativeKey];
    return typeof v === 'boolean' ? v : def;
  };
  const gsvRange = (nativeKey, def, min, max, step, fmt) =>
    rangeControl(
      gsvAdvVal(nativeKey, def),
      (v) => setGsvAdv(nativeKey, v),
      min,
      max,
      step,
      fmt,
    );
  const gsvAdvNum = (nativeKey, def, min, max, step) => (
    <input
      className="dsh-tts-controls-input dsh-tts-controls-input-num"
      type="number"
      min={min}
      max={max}
      step={step}
      value={gsvAdvVal(nativeKey, def)}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n)) setGsvAdv(nativeKey, n);
      }}
    />
  );
  const gsvSection = (
    <ProviderPanel
      title={t('section.gsv')}
      description={t('gsv.desc')}
      status={providerStatus.gsv}
    >
      {helpFold(
        <ol className="dsh-tts-steps">
          {[
            t('gsv.help.step1'),
            t('gsv.help.step2'),
            t('gsv.help.step3'),
            t('gsv.help.step4'),
          ].map((text, i) => (
            <li key={i}>{text}</li>
          ))}
        </ol>,
        <div className="dsh-tts-help-note">{t('gsv.help.note')}</div>,
        <div className="dsh-tts-onboard-steps">{t('gsv.need')}</div>,
      )}
      {field(
        t('gsv.field.baseUrl'),
        <TextInput
          value={shared.gsv.baseUrl}
          placeholder="http://127.0.0.1:9880"
          autoComplete="off"
          onChange={(v) => {
            // baseUrl is service-class: persist locally + push to the Host
            shared.gsv.baseUrl = v;
            setGsvTick((n) => n + 1);
          }}
          onBlur={(e) => {
            const v = String(e.target.value || '').trim();
            if (v && !/^https?:\/\//i.test(v)) return;
            setGsv('baseUrl', v || GSV_DEFAULTS.baseUrl);
          }}
        />,
        t('gsv.field.baseUrl.tip'),
        'req',
      )}
      {field(
        t('gsv.field.refAudio'),
        <TextInput
          value={shared.gsv.refAudio}
          placeholder={t('gsv.field.refAudio.placeholder')}
          autoComplete="off"
          onChange={(v) => setGsv('refAudio', v)}
        />,
        t('gsv.field.refAudio.tip'),
        'req',
      )}
      {field(
        t('gsv.field.promptText'),
        <TextInput
          value={shared.gsv.promptText}
          placeholder={t('gsv.field.promptText.placeholder')}
          autoComplete="off"
          onChange={(v) => setGsv('promptText', v)}
        />,
        t('gsv.field.promptText.tip'),
        'opt',
      )}
      {field(
        t('gsv.field.promptLang'),
        <TtsSelect
          value={shared.gsv.promptLang}
          options={GSV_PROMPT_LANGS.map((x) => [x, x])}
          onChange={(v) => setGsv('promptLang', v)}
        />,
        t('gsv.field.promptLang.tip'),
        'opt',
      )}
      {field(
        t('gsv.field.textLang'),
        <TtsSelect
          value={shared.gsv.textLang}
          options={GSV_LANGS.map((x) => [x, x])}
          onChange={(v) => setGsv('textLang', v)}
        />,
        t('gsv.field.textLang.tip'),
        'opt',
      )}
      {field(
        t('gsv.field.mediaType'),
        <TtsSelect
          value={shared.gsv.mediaType}
          options={GSV_MEDIA_TYPES.map((x) => [x, x])}
          onChange={(v) => setGsv('mediaType', v)}
        />,
        t('gsv.field.mediaType.tip'),
        'opt',
      )}
      {field(
        t('gsv.field.speed'),
        rangeControl(
          shared.gsv.speed,
          (v) => setGsv('speed', v),
          0.25,
          4,
          0.05,
          (v) => Number(v).toFixed(2),
        ),
        t('gsv.field.speed.tip'),
        'opt',
      )}
      {field(
        t('gsv.field.splitMethod'),
        <TtsSelect
          value={shared.gsv.splitMethod}
          options={GSV_SPLIT_METHODS.map((x) => [x, x])}
          onChange={(v) => setGsv('splitMethod', v)}
        />,
        t('gsv.field.splitMethod.tip'),
        'opt',
      )}
      <details className="dsh-tts-advanced">
        <summary>{t('section.advanced')}</summary>
        {field(
          t('gsv.adv.topK'),
          gsvRange('top_k', GSV_ADV_DEFAULTS.topK, 1, 50, 1, (v) =>
            String(v),
          ),
          t('gsv.adv.topK.tip'),
        )}
        {field(
          t('gsv.adv.topP'),
          gsvRange('top_p', GSV_ADV_DEFAULTS.topP, 0, 1, 0.05, (v) =>
            Number(v).toFixed(2),
          ),
          t('gsv.adv.topP.tip'),
        )}
        {field(
          t('gsv.adv.temperature'),
          gsvRange(
            'temperature',
            GSV_ADV_DEFAULTS.temperature,
            0,
            1.5,
            0.05,
            (v) => Number(v).toFixed(2),
          ),
          t('gsv.adv.temperature.tip'),
        )}
        {field(
          t('gsv.adv.repetitionPenalty'),
          gsvRange(
            'repetition_penalty',
            GSV_ADV_DEFAULTS.repetitionPenalty,
            0.5,
            2,
            0.05,
            (v) => Number(v).toFixed(2),
          ),
          t('gsv.adv.repetitionPenalty.tip'),
        )}
        {field(
          t('gsv.adv.batchSize'),
          gsvRange(
            'batch_size',
            GSV_ADV_DEFAULTS.batchSize,
            1,
            20,
            1,
            (v) => String(v),
          ),
          t('gsv.adv.batchSize.tip'),
        )}
        {field(
          t('gsv.adv.seed'),
          gsvAdvNum('seed', GSV_ADV_DEFAULTS.seed, -1, 999999, 1),
          t('gsv.adv.seed.tip'),
        )}
        {field(
          t('gsv.adv.parallelInfer'),
          <TtsSwitch
            checked={gsvAdvBool(
              'parallel_infer',
              GSV_ADV_DEFAULTS.parallelInfer,
            )}
            label={t('gsv.adv.parallelInfer')}
            onChange={(v) => setGsvAdv('parallel_infer', v)}
          />,
          t('gsv.adv.parallelInfer.tip'),
        )}
        <div className="dsh-tts-note dsh-tts-adv-note">
          {t('gsv.adv.note')}
        </div>
      </details>
      <div className="dsh-tts-field">
        <div className="dsh-tts-controls-row">
          <span className="dsh-tts-controls-label">{''}</span>
          <button
            type="button"
            className="dsh-tts-browse"
            onClick={testGsv}
            disabled={!!gsvTest.busy}
          >
            {gsvTest.busy ? t('gsv.testing') : t('gsv.test')}
          </button>
        </div>
        {gsvTest.ok || gsvTest.error ? (
          <div
            className={
              'dsh-tts-note ' +
              (gsvTest.error
                ? 'dsh-tts-error'
                : 'dsh-tts-compact-info dsh-tts-compact-ok')
            }
          >
            {gsvTest.error || gsvTest.ok}
          </div>
        ) : null}
      </div>
    </ProviderPanel>
  );
  const cloudHost = shared.cloudHost || {};
  const cloudUsageRows =
    cloudUsage && cloudUsage.tiers
      ? ['standard', 'wavenet', 'neural2', 'chirp3'].map((tier) => (
          <div key={tier} className="dsh-tts-diag-row dsh-tts-usage-row">
            <span className="dsh-tts-diag-name">
              {t('cloud.usage.' + tier)}
            </span>
            <span className="dsh-tts-diag-state">
              {(cloudUsage.tiers[tier].used || 0).toLocaleString() +
                ' / ' +
                (cloudUsage.tiers[tier].limit || 0).toLocaleString() +
                ' ' +
                t('cloud.usage.unit')}
            </span>
          </div>
        ))
      : null;
  const cloudSection = (
    <ProviderPanel
      title={t('section.cloud')}
      description={t('cloud.short')}
      status={providerStatus.cloud}
    >
      {helpFold(
        <div className="dsh-tts-onboard-desc">{t('cloud.desc')}</div>,
        <div className="dsh-tts-onboard-title">
          {t('cloud.onboard.title')}
        </div>,
        <div className="dsh-tts-onboard-desc">
          {t('cloud.onboard.desc')}
        </div>,
        <button
          type="button"
          className="dsh-tts-browse"
          onClick={runDiagnose}
          disabled={(diag && diag.running) || undefined}
        >
          {t('diag.run')}
        </button>,
      )}
      {field(
        t('cloud.voice'),
        <div className="dsh-tts-path">
          <TtsSelect
            value={
              CLOUD_VOICES.indexOf(shared.cloud.voice) >= 0
                ? shared.cloud.voice
                : '__custom'
            }
            options={CLOUD_VOICES.map((v) => [v, v]).concat([
              ['__custom', t('cloud.voice.custom')],
            ])}
            onChange={(v) => {
              if (v !== '__custom') setCloud('voice', v);
            }}
          />
          {CLOUD_VOICES.indexOf(shared.cloud.voice) >= 0 ? null : (
            <TextInput
              value={shared.cloud.voice}
              placeholder="cmn-CN-Neural2-A"
              onChange={(v) => setCloud('voice', v)}
            />
          )}
        </div>,
        t('cloud.voice.tip'),
      )}
      {field(
        t('cloud.key'),
        <TextInput
          type="password"
          value={cloudKey}
          placeholder={t('cloud.key.placeholder')}
          autoComplete="off"
          clearable={false}
          onChange={(v) => setCloudKey(v)}
          suffix={
            <button
              type="button"
              className="dsh-tts-browse"
              onClick={saveCloudConfig}
              disabled={!!(cloudSave && cloudSave.busy)}
            >
              {cloudSave && cloudSave.busy
                ? t('cloud.saving')
                : t('cloud.save')}
            </button>
          }
        />,
        (cloudHost.apiKeySet
          ? t('cloud.key.saved') + cloudHost.apiKeyTail + '。'
          : '') + t('cloud.key.tip'),
      )}
      {field(
        t('cloud.project'),
        <TextInput
          value={
            cloudProject === null
              ? cloudHost.projectId || ''
              : cloudProject
          }
          placeholder="my-gcp-project"
          autoComplete="off"
          onChange={(v) => setCloudProject(v)}
        />,
        t('cloud.project.tip'),
      )}
      {cloudSave && (cloudSave.error || cloudSave.ok) ? (
        <div
          className={
            cloudSave.error
              ? 'dsh-tts-error'
              : 'dsh-tts-compact-info dsh-tts-compact-ok'
          }
        >
          {cloudSave.error || cloudSave.ok}
        </div>
      ) : null}
      {field(
        t('cloud.test'),
        <div className="dsh-tts-path">
          <button
            type="button"
            className="dsh-tts-browse"
            onClick={testCloudKey}
            disabled={
              !!(cloudTest && cloudTest.busy) || !cloudHost.apiKeySet
            }
          >
            {cloudTest && cloudTest.busy
              ? t('cloud.testing')
              : t('cloud.test')}
          </button>
          {cloudHost.apiKeySet ? (
            <button
              type="button"
              className="dsh-tts-browse dsh-tts-clear"
              onClick={clearCloudKey}
              disabled={!!(cloudSave && cloudSave.busy)}
            >
              {t('cloud.clear')}
            </button>
          ) : (
            <span className="dsh-tts-compact-info">
              {t('host.cloudNoKey')}
            </span>
          )}
        </div>,
        cloudTest && (cloudTest.error || cloudTest.ok) ? (
          <div
            className={
              cloudTest.error
                ? 'dsh-tts-error'
                : 'dsh-tts-compact-info dsh-tts-compact-ok'
            }
          >
            {cloudTest.error || cloudTest.ok}
          </div>
        ) : (
          t('cloud.voice.tip')
        ),
      )}
      <div className="dsh-tts-module-info">
        <div className="dsh-tts-module-title">
          {t('cloud.usage.title') +
            (cloudUsage && cloudUsage.month
              ? ' · ' + cloudUsage.month
              : '')}
        </div>
        <div className="dsh-tts-preview-row">
          <button
            type="button"
            className="dsh-tts-browse"
            onClick={refreshCloudUsage}
            disabled={!!(cloudUsage && cloudUsage.loading)}
          >
            {cloudUsage && cloudUsage.loading
              ? t('cloud.usage.loading')
              : t('cloud.usage.refresh')}
          </button>
        </div>
      </div>
      {cloudUsage && cloudUsage.error ? (
        <div className="dsh-tts-error">{cloudUsage.error}</div>
      ) : null}
      {cloudUsageRows}
      <div className="dsh-tts-module-desc">
        {t('cloud.usage.localNote')}
      </div>
      {soundFields}
    </ProviderPanel>
  );

  const overlaySection = (
    <div className="dsh-tts-module">
      <div className="dsh-tts-module-info">
        <div className="dsh-tts-module-title">
          {t('overlay.showToggle')}
        </div>
        <div className="dsh-tts-module-desc">
          {t('overlay.showToggle.desc')}
        </div>
      </div>
      <TtsSwitch
        checked={!!shared.showReadingOverlay}
        label={t('overlay.showToggle')}
        onChange={(v) => {
          shared.showReadingOverlay = v;
          saveSettings();
          notify();
        }}
      />
    </div>
  );

  const scrollFollowSection = (
    <div className="dsh-tts-module">
      <div className="dsh-tts-module-info">
        <div className="dsh-tts-module-title">
          {t('scrollFollow.label')}
        </div>
        <div className="dsh-tts-module-desc">{t('scrollFollow.desc')}</div>
      </div>
      <TtsSwitch
        checked={!!shared.showScrollFollow}
        label={t('scrollFollow.label')}
        onChange={(v) => {
          shared.showScrollFollow = v;
          saveSettings();
          notify();
        }}
      />
    </div>
  );

  // One switch row for the feature, then — only when it is on — the two
  // event rows and the voice picker. A column of 13px labels with native
  // boxes read as a form; the shell nests these as indented rows instead.
  const notifySection = (
    <div className="dsh-tts-module dsh-tts-module-stack">
      {switchRow(
        t('notify.title'),
        t('notify.desc'),
        !!shared.notify.enabled,
        (v) => {
          shared.notify.enabled = v;
          saveSettings();
          notify();
        },
        t('notify.enabled'),
      )}
      {shared.notify.enabled ? (
        <div className="dsh-tts-switch-group">
          {switchRow(
            t('notify.approval'),
            null,
            !!shared.notify.approval,
            (v) => {
              shared.notify.approval = v;
              saveSettings();
              notify();
            },
            t('notify.approval'),
          )}
          {switchRow(
            t('notify.approvalResult'),
            null,
            !!shared.notify.approvalResult,
            (v) => {
              shared.notify.approvalResult = v;
              saveSettings();
              notify();
            },
            t('notify.approvalResult'),
          )}
          <div className="dsh-tts-controls-row">
            <span className="dsh-tts-controls-label">
              {t('notify.voice')}
            </span>
            <TtsSelect
              value={shared.notify.voice}
              options={voices()
                .filter((v) => !shared.removedVoices.has(v[0]))
                .map((v) => [v[0], v[1]])}
              onChange={(v) => {
                shared.notify.voice = v;
                saveSettings();
                notify();
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
  // ---- global drag & drop ----
  // Window-level file receiving (the official composer does the same):
  // while a file is dragged anywhere over the panel and the current
  // provider accepts reference audio (Index-TTS2 / CosyVoice), the whole
  // panel highlights and a drop uploads it — not just the dedicated zone.
  // The inner UploadZone stops propagation on its own drop, so dropping on
  // the zone never double-fires this handler.
  const AUDIO_EXTS = AUDIO_UPLOAD_EXTS;
  const onPanelDragOver = (e) => {
    if (provider !== 'index-tts2' && provider !== 'cosyvoice') return;
    const dt = e.dataTransfer;
    if (
      !dt ||
      (dt.types && Array.prototype.indexOf.call(dt.types, 'Files') < 0)
    )
      return;
    // don't double-highlight when already over the dedicated zone
    if (
      e.target &&
      e.target.closest &&
      e.target.closest('.dsh-tts-dropzone')
    )
      return;
    e.preventDefault();
    setDragOverProvider(true);
  };
  const onPanelDragLeave = (e) => {
    const root = e.currentTarget;
    if (e.relatedTarget && root.contains(e.relatedTarget)) return;
    setDragOverProvider(false);
  };
  const onPanelDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOverProvider(false);
    if (provider !== 'index-tts2' && provider !== 'cosyvoice') return;
    const files = e.dataTransfer && e.dataTransfer.files;
    const f = files && files[0];
    if (!f) return;
    const ext = String(f.name || '')
      .split('.')
      .pop()
      .toLowerCase();
    if (AUDIO_EXTS.indexOf(ext) < 0) return;
    if (provider === 'index-tts2') uploadIndexVoice(f);
    else uploadCosyVoice(f);
  };
  return (
    <div
      className="dsh-tts-settings"
      onDragOver={onPanelDragOver}
      onDragLeave={onPanelDragLeave}
      onDrop={onPanelDrop}
    >
      {dragOverProvider ? (
        <div className="dsh-tts-dropoverlay">
          <div className="dsh-tts-dropoverlay-inner">
            {t('upload.dropHere')}
          </div>
        </div>
      ) : null}
      <div className="dsh-tts-module">
        <div className="dsh-tts-module-info">
          <div className="dsh-tts-module-title">
            <StatusDot
              state={providerStatus[providerStatusKey(provider)]}
            />
            {t('provider.label')}
          </div>
          <div className="dsh-tts-module-desc">
            {provider === 'browser'
              ? t('browser.description')
              : provider === 'breeze'
              ? t('breeze.description')
              : provider === 'index-tts2'
                ? t('provider.help.index')
                : provider === 'cosyvoice'
                  ? t('provider.help.cosy')
                  : provider === 'google-cloud-tts'
                    ? t('provider.help.cloud')
                    : provider === 'gpt-sovits'
                      ? t('provider.help.gsv')
                      : t('provider.help.edge')}
          </div>
        </div>
        <TtsSelect
          className="dsh-tts-dd-provider"
          wide={true}
          value={provider}
          options={[
            ['browser', t('browser.title'), t('browser.kind')],
            ['edge-tts', 'Edge TTS', t('provider.kind.online')],
            ['breeze', 'Breeze TTS 2', t('provider.kind.local')],
            ['index-tts2', t('provider.index'), t('provider.kind.local')],
            ['cosyvoice', t('provider.cosy'), t('provider.kind.local')],
            [
              'google-cloud-tts',
              t('provider.cloud'),
              t('provider.kind.online'),
            ],
            ['gpt-sovits', t('provider.gsv'), t('provider.kind.local')],
          ]}
          onChange={(v) => changeProvider(v)}
        />
      </div>
      {provider === 'browser' ? (
        <BrowserSpeechPanel onStatus={(state) => {
          shared.providerStatus.browser = state;
          setProviderStatus({ ...shared.providerStatus });
        }} />
      ) : null}
      {provider === 'breeze' ? (
        <BreezePanel
          onStatus={(state) => {
            shared.providerStatus.breeze = state;
            setProviderStatus({ ...shared.providerStatus });
          }}
        />
      ) : null}
      {provider === 'index-tts2' ? indexSection : null}
      {provider === 'cosyvoice' ? cosySection : null}
      {provider === 'gpt-sovits' ? gsvSection : null}
      {provider === 'google-cloud-tts' ? cloudSection : null}
      {provider === 'edge-tts' ? edgeSection : null}
      {provider !== 'browser' ? diagModule() : null}
      {overlaySection}
      {scrollFollowSection}
      {notifySection}
      <div className="dsh-tts-module dsh-tts-module-stack">
        <div className="dsh-tts-module-info">
          <div className="dsh-tts-module-title">{t('prep.title')}</div>
          <div className="dsh-tts-module-desc">{t('prep.desc')}</div>
        </div>
        {shared.preprocess.length ? (
          <div className="dsh-tts-prep-list">
            {shared.preprocess.map((rule, i) => {
              const patternOk =
                typeof rule.pattern === 'string' && rule.pattern === ''
                  ? true
                  : !!compilePreprocessRule(rule);
              const setRule = (key, value) => {
                shared.preprocess[i][key] = value;
                saveSettings();
                repaintPrep();
              };
              return (
                <div
                  key={i}
                  className="dsh-tts-prep-row"
                  data-invalid={patternOk ? 'false' : 'true'}
                >
                  <TextInput
                    className="dsh-tts-prep-pattern"
                    value={rule.pattern}
                    aria-label={t('prep.pattern')}
                    placeholder={t('prep.patternPh')}
                    onChange={(v) => setRule('pattern', v)}
                  />
                  <TextInput
                    className="dsh-tts-prep-replace"
                    value={rule.replace}
                    aria-label={t('prep.replace')}
                    placeholder={t('prep.replacePh')}
                    onChange={(v) => setRule('replace', v)}
                  />
                  <TtsSwitch
                    checked={rule.enabled !== false}
                    label={t('prep.pattern') + ' ' + (i + 1)}
                    onChange={(v) => setRule('enabled', v)}
                  />
                  <button
                    type="button"
                    className="dsh-tts-browse"
                    aria-label={t('prep.remove')}
                    title={t('prep.remove')}
                    onClick={() => {
                      shared.preprocess.splice(i, 1);
                      saveSettings();
                      repaintPrep();
                    }}
                  >
                    {t('prep.remove')}
                  </button>
                  {patternOk ? null : (
                    <span className="dsh-tts-prep-invalid">
                      {t('prep.invalid')}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="dsh-tts-prep-empty">{t('prep.empty')}</div>
        )}
        <div className="dsh-tts-prep-actions">
          {shared.preprocess.length < PREPROCESS_MAX_RULES ? (
            <button
              type="button"
              className="dsh-tts-browse"
              onClick={() => {
                shared.preprocess.push({
                  pattern: '',
                  replace: '',
                  enabled: true,
                });
                saveSettings();
                repaintPrep();
              }}
            >
              {t('prep.add')}
            </button>
          ) : (
            <span className="dsh-tts-prep-hint">{t('prep.max')}</span>
          )}
          <button
            type="button"
            className="dsh-tts-browse"
            onClick={() => {
              if (shared.preprocess.length >= PREPROCESS_MAX_RULES) return;
              shared.preprocess.push({
                pattern: '（[^）]*）',
                replace: '',
                enabled: true,
              });
              saveSettings();
              repaintPrep();
            }}
          >
            {t('prep.tplZh')}
          </button>
          <button
            type="button"
            className="dsh-tts-browse"
            onClick={() => {
              if (shared.preprocess.length >= PREPROCESS_MAX_RULES) return;
              shared.preprocess.push({
                pattern: '\\([^)]*\\)',
                replace: '',
                enabled: true,
              });
              saveSettings();
              repaintPrep();
            }}
          >
            {t('prep.tplEn')}
          </button>
        </div>
        <div className="dsh-tts-prep-test">
          <div className="dsh-tts-prep-test-label">
            {t('prep.testTitle') + '：' + t('prep.testIn')}
          </div>
          <div className="dsh-tts-prep-test-out">
            {applyPreprocess(t('prep.testIn')) || t('prep.testEmpty')}
          </div>
        </div>
      </div>
      <div className="dsh-tts-module">
        <div className="dsh-tts-module-info">
          <div className="dsh-tts-module-title">{t('read.raw')}</div>
          <div className="dsh-tts-module-desc">{t('read.rawTip')}</div>
        </div>
        <TtsSwitch
          checked={!!shared.rawMarkdown}
          label={t('read.raw')}
          onChange={(v) => {
            shared.rawMarkdown = v;
            saveSettings();
            notify();
          }}
        />
      </div>
      <div className="dsh-tts-module dsh-tts-reset">
        <div className="dsh-tts-module-info">
          <div className="dsh-tts-module-title">{t('settings.reset')}</div>
          <div className="dsh-tts-module-desc">{resetMsg || ' '}</div>
        </div>
        <button
          type="button"
          className="dsh-tts-browse"
          onClick={onResetSettings}
        >
          {t('settings.reset')}
        </button>
      </div>
      <div className="dsh-tts-module dsh-tts-module-stack">
        <div className="dsh-tts-module-info">
          <div className="dsh-tts-module-title">{t('preview.title')}</div>
        </div>
        <div className="dsh-tts-preview-row">
          <input
            className="dsh-tts-preview-input"
            value={preview}
            aria-label={t('preview.text')}
            onChange={(e) => setPreview(e.target.value)}
          />
          <button
            type="button"
            className="dsh-tts-preview-btn"
            aria-label={
              isPreviewPlaying ? t('preview.stop') : t('preview.play')
            }
            title={
              isPreviewPlaying ? t('preview.playing') : t('preview.play')
            }
            onClick={onPreview}
          >
            {isPreviewPlaying ? SpinnerIcon() : PlayIcon()}
          </button>
        </div>
        {error ? (
          <div className="dsh-tts-error" role="status">
            {error}
          </div>
        ) : null}
        {isPreviewPlaying &&
        shared.chunkProgress &&
        shared.chunkProgress.total > 1 ? (
          <div className="dsh-tts-status" role="status">
            {t('chunk.playing.lead') +
              shared.chunkProgress.index +
              '/' +
              shared.chunkProgress.total +
              (shared.stalling
                ? t('chunk.stalling')
                : t('chunk.playing.tail'))}
          </div>
        ) : null}
      </div>
      <div className="dsh-tts-footnote">{t('footnote')}</div>
      <div className="dsh-tts-footnote">
        {t('report.hint.lead')}
        <a
          href="https://github.com/1624318455/dsh-plugin-tts/issues"
          target="_blank"
          rel="noreferrer"
        >
          {'https://github.com/1624318455/dsh-plugin-tts/issues'}
        </a>
        {t('report.hint.tail')}
      </div>
    </div>
  );
}

export function mount(): void {
  slots.inject('settings.plugins.tab', () =>
    slots.register(
      {
        name: 'settings.plugins.tab',
        key: 'tts',
        id: 'tts',
        order: 20,
        label: () => t('tab.voice'),
      },
      VoiceSettingsPanel,
    ),
  );
}
