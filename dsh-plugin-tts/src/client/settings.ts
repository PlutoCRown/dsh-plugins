// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import {
  canReadSession,
  isArchivedSession,
  syncArchivedSessions,
} from './archive.js';
import {
  PREPROCESS_MAX_RULES,
  applyPreprocess,
  compilePreprocessRule,
  plainText,
} from './preprocess.js';
import { BREEZE_DEFAULTS } from './breeze-config.js';
import { BROWSER_SPEECH_DEFAULTS, browserSpeechSettings } from './browser-speech.js';
import { shared } from './state.js';
import { notify } from './subscription.js';

// ---------- settings persistence (voice / auto-read / provider / prosody) ----------
// README Known-limits: voice & auto-read used to be in-memory only and reset
// on refresh. Persist the user's settings to localStorage and restore them on
// load, so refresh / reopen doesn't lose the choice.
export const SETTINGS_KEY = 'dsh-tts-settings';

export const PROSODY_DEFAULTS = { rate: 0, pitch: 0, volume: 0 };

export const INDEX_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:7880',
  voice: '',
  cleanText: true,
  emoControlMethod: 0,
  emoRefPath: '',
  emoWeight: 0.65,
  emoText: '',
  emoRandom: false,
  maxTextTokensPerSegment: 120,
  doSample: true,
  topP: 0.8,
  topK: 30,
  temperature: 0.8,
  lengthPenalty: 0.0,
  numBeams: 3,
  repetitionPenalty: 10.0,
  maxMelTokens: 1500,
};

export const CLOUD_DEFAULTS = {
  voice: 'cmn-CN-Wavenet-A',
};

// Fixed Cloud voice ids (ASCII labels, no i18n needed). Custom ids
// (Neural2/Chirp/others) can be typed free-form in the same input.
export const CLOUD_VOICES = [
  'cmn-CN-Standard-A',
  'cmn-CN-Standard-B',
  'cmn-CN-Standard-C',
  'cmn-CN-Standard-D',
  'cmn-CN-Wavenet-A',
  'cmn-CN-Wavenet-B',
  'cmn-CN-Wavenet-C',
  'cmn-CN-Wavenet-D',
];

export const COSY_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:7890',
  voice: '',
  promptText: '',
  speed: 1.0,
  seed: 0,
};

// GPT-SoVITS: only baseUrl is service-class (Host file only); reference
// audio + synthesis params stay in localStorage as UI prefs.
export const GSV_DEFAULTS = {
  baseUrl: 'http://127.0.0.1:9880',
  refAudio: '',
  promptText: '',
  promptLang: 'zh',
  textLang: 'auto',
  mediaType: 'wav',
  speed: 1.0,
  splitMethod: 'auto',
  extraBody: '',
};

// api_v2.py only accepts wav / ogg / aac; mp3 returns HTTP 400.
export const GSV_MEDIA_TYPES = ['wav', 'ogg', 'aac'];

export const GSV_LANGS = ['auto', 'zh', 'en', 'ja', 'ko', 'yue'];

export const GSV_PROMPT_LANGS = ['zh', 'en', 'ja', 'ko', 'yue'];

export const GSV_SPLIT_METHODS = [
  'auto',
  'cut0',
  'cut1',
  'cut2',
  'cut3',
  'cut4',
  'cut5',
];

// Mirrors GSV_SAMPLING in lib/index.mjs. The UI only writes a field
// into extraBody once the user actually moves that control, so an
// untouched panel leaves the engine defaults completely alone.
export const GSV_ADV_DEFAULTS = {
  topK: 15,
  topP: 1.0,
  temperature: 1.0,
  repetitionPenalty: 1.35,
  batchSize: 1,
  seed: 42,
  parallelInfer: true,
};

export const sharedDefaults = {
  autoRead: false,
  voice: 'zh-CN-XiaoxuanNeural',
  provider: 'edge-tts',
  rawMarkdown: false,
  notify: {
    enabled: false,
    approval: true,
    approvalResult: false,
    voice: 'zh-CN-XiaoxuanNeural',
  },
};

// Service addresses and Cloud credentials belong to the Host file;
// voice selections and synthesis preferences stay in browser storage.
export const HOST_INDEX_KEYS = ['baseUrl'];

export const HOST_COSY_KEYS = ['baseUrl'];

// GPT-SoVITS: only baseUrl is service-class (Host file only).
export const HOST_GSV_KEYS = ['baseUrl'];

export function loadSettings() {
  try {
    const store = globalThis.localStorage;
    if (!store) return;
    const raw = store.getItem(SETTINGS_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (typeof data.autoRead === 'boolean')
      shared.autoRead = data.autoRead;
    if (typeof data.voice === 'string') shared.voice = data.voice;
    if (
      data.provider === 'browser' ||
      data.provider === 'breeze' ||
      data.provider === 'edge-tts' ||
      data.provider === 'index-tts2' ||
      data.provider === 'cosyvoice' ||
      data.provider === 'google-cloud-tts' ||
      data.provider === 'gpt-sovits'
    )
      shared.provider = data.provider;
    else shared.provider = sharedDefaults.provider;
    shared.browser = browserSpeechSettings(data.browser);
    if (typeof data.rawMarkdown === 'boolean')
      shared.rawMarkdown = data.rawMarkdown;
    if (typeof data.showReadingOverlay === 'boolean')
      shared.showReadingOverlay = data.showReadingOverlay;
    if (typeof data.showScrollFollow === 'boolean')
      shared.showScrollFollow = data.showScrollFollow;
    // Drop malformed preprocessing entries instead of throwing on corrupted storage.
    if (Array.isArray(data.preprocess)) {
      const rules = [];
      for (const r of data.preprocess) {
        if (!r || typeof r !== 'object') continue;
        if (typeof r.pattern !== 'string' || typeof r.replace !== 'string')
          continue;
        if (rules.length >= PREPROCESS_MAX_RULES) break;
        rules.push({
          pattern: r.pattern,
          replace: r.replace,
          enabled: r.enabled !== false,
        });
      }
      shared.preprocess = rules;
    }
    const prosody = data.prosody ?? {};
    for (const key in PROSODY_DEFAULTS) {
      if (Number.isFinite(prosody[key]))
        shared.prosody[key] = prosody[key];
    }
    if (data.breeze && typeof data.breeze === 'object') {
      for (const key in BREEZE_DEFAULTS)
        if (key !== 'baseUrl' && key in data.breeze)
          shared.breeze[key] = data.breeze[key];
    }
    if (data.index && typeof data.index === 'object') {
      for (const k in INDEX_DEFAULTS) {
        if (k === 'baseUrl') continue;
        if (k in data.index) shared.index[k] = data.index[k];
      }
    }
    // CosyVoice voice + params are local UI prefs (only baseUrl is
    // service-class). Same layered pattern as Index-TTS2.
    if (data.cosy && typeof data.cosy === 'object') {
      for (const k in COSY_DEFAULTS) {
        if (k === 'baseUrl') continue;
        if (k in data.cosy) shared.cosy[k] = data.cosy[k];
      }
    }
    // Cloud voice is a local UI pref; credentials belong to the Host file.
    if (data.cloud && typeof data.cloud === 'object') {
      if (
        typeof data.cloud.voice === 'string' &&
        data.cloud.voice !== ''
      ) {
        shared.cloud.voice = data.cloud.voice;
      }
    }
    // GPT-SoVITS: every field but baseUrl is a local UI pref; the
    // service address is pulled from the Host file after loadSettings.
    if (data.gsv && typeof data.gsv === 'object') {
      for (const k in GSV_DEFAULTS) {
        if (k === 'baseUrl') continue;
        if (k in data.gsv) shared.gsv[k] = data.gsv[k];
      }
    }
    if (data.notify && typeof data.notify === 'object') {
      for (const k in sharedDefaults.notify) {
        if (k in data.notify) shared.notify[k] = data.notify[k];
      }
    }
  } catch (e) {
    /* bad/corrupt stored settings — keep defaults */
  }
}

export function saveSettings() {
  try {
    const store = globalThis.localStorage;
    if (!store) return;
    // Service addresses and Cloud credentials remain in the Host file.
    const breezeLocal = { ...shared.breeze };
    delete breezeLocal.baseUrl;
    const indexLocal = Object.assign({}, shared.index);
    for (const k of HOST_INDEX_KEYS) delete indexLocal[k];
    const cosyLocal = Object.assign({}, shared.cosy);
    for (const k of HOST_COSY_KEYS) delete cosyLocal[k];
    const gsvLocal = Object.assign({}, shared.gsv);
    for (const k of HOST_GSV_KEYS) delete gsvLocal[k];
    const data = {
      autoRead: shared.autoRead,
      voice: shared.voice,
      provider: shared.provider,
      browser: { ...shared.browser },
      breeze: breezeLocal,
      rawMarkdown: shared.rawMarkdown,
      showReadingOverlay: shared.showReadingOverlay,
      showScrollFollow: shared.showScrollFollow,
      preprocess: shared.preprocess,
      prosody: { ...shared.prosody },
      index: indexLocal,
      cosy: cosyLocal,
      gsv: gsvLocal,
      cloud: Object.assign({}, shared.cloud),
      notify: Object.assign({}, shared.notify),
    };
    store.setItem(SETTINGS_KEY, JSON.stringify(data));
  } catch (e) {
    /* non-fatal */
  }
}

export function resetSettings() {
  shared.autoRead = sharedDefaults.autoRead;
  shared.voice = sharedDefaults.voice;
  shared.provider = sharedDefaults.provider;
  shared.rawMarkdown = sharedDefaults.rawMarkdown;
  shared.preprocess = [];
  Object.assign(shared.breeze, BREEZE_DEFAULTS);
  Object.assign(shared.browser, BROWSER_SPEECH_DEFAULTS);
  shared.showReadingOverlay = false;
  shared.showScrollFollow = false;
  for (const k in sharedDefaults.notify)
    shared.notify[k] = sharedDefaults.notify[k];
  Object.assign(shared.prosody, PROSODY_DEFAULTS);
  for (const k in INDEX_DEFAULTS) shared.index[k] = INDEX_DEFAULTS[k];
  for (const k in COSY_DEFAULTS) shared.cosy[k] = COSY_DEFAULTS[k];
  for (const k in CLOUD_DEFAULTS) shared.cloud[k] = CLOUD_DEFAULTS[k];
  for (const k in GSV_DEFAULTS) shared.gsv[k] = GSV_DEFAULTS[k];
  shared.cloudHost = { apiKeySet: false, apiKeyTail: '', projectId: '' };
  try {
    const store = globalThis.localStorage;
    if (store) store.removeItem(SETTINGS_KEY);
  } catch (e) {}
  // best-effort: reset the Host service config too (defaults = clear keys)
  try {
    fetch('/dsh-tts-api/breeze-config-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        breeze: { baseUrl: BREEZE_DEFAULTS.baseUrl },
      }),
    }).catch(() => {});
  } catch {}
  try {
    pushHostIndex({ baseUrl: '' });
  } catch (e) {}
  try {
    pushHostCosy({ baseUrl: '' });
  } catch (e) {}
  try {
    pushHostCloud({ apiKey: '', projectId: '' });
  } catch (e) {}
  try {
    pushHostGsv({ baseUrl: '' });
  } catch (e) {}
  try {
    refreshCloudConfig();
  } catch (e) {}
  try {
    refreshGsvConfig();
  } catch (e) {}
  notify();
}

// Push service-class keys to the Host file (fire-and-forget, non-fatal).
export function pushHostIndex(patch) {
  try {
    fetch('/dsh-tts-api/index-config-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index: patch }),
    }).catch(() => {});
  } catch (e) {}
}

export function pushHostCosy(patch) {
  try {
    fetch('/dsh-tts-api/cosy-config-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cosy: patch }),
    }).catch(() => {});
  } catch (e) {}
}

// Cloud: apiKey/projectId are Host-file-only (write goes through
// pushHostCloud; the key input is write-only and never echoed back).
// refreshCloudConfig pulls the apiKeySet/tail/projectId display state.
export function pushHostCloud(patch) {
  try {
    fetch('/dsh-tts-api/cloud-config-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cloud: patch }),
    }).catch(() => {});
  } catch (e) {}
}

export function refreshCloudConfig() {
  try {
    fetch('/dsh-tts-api/cloud-config')
      .then((r) => r.json().catch(() => null))
      .then((d) => {
        try {
          const srv = (d && d.cloud) || {};
          const next = {
            apiKeySet: srv.apiKeySet === true,
            apiKeyTail:
              typeof srv.apiKeyTail === 'string' ? srv.apiKeyTail : '',
            projectId:
              typeof srv.projectId === 'string' ? srv.projectId : '',
          };
          const prev = shared.cloudHost || {};
          if (
            prev.apiKeySet !== next.apiKeySet ||
            prev.apiKeyTail !== next.apiKeyTail ||
            prev.projectId !== next.projectId
          ) {
            shared.cloudHost = next;
            notify();
          }
        } catch (e) {}
      })
      .catch(() => {});
  } catch (e) {}
}

// GPT-SoVITS: baseUrl is the only service-class key (Host file only).
// There is no API key — a local api_v2.py needs no authentication.
export function pushHostGsv(patch) {
  try {
    fetch('/dsh-tts-api/gsv-config-save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gsv: patch }),
    }).catch(() => {});
  } catch (e) {}
}

export function refreshGsvConfig() {
  try {
    fetch('/dsh-tts-api/gsv-config')
      .then((r) => r.json().catch(() => null))
      .then((d) => {
        try {
          const srv = (d && d.gsv) || {};
          if (
            typeof srv.baseUrl === 'string' &&
            srv.baseUrl !== '' &&
            shared.gsv.baseUrl !== srv.baseUrl
          ) {
            shared.gsv.baseUrl = srv.baseUrl;
            notify();
          }
        } catch (e) {}
      })
      .catch(() => {});
  } catch (e) {}
}

// Pull the Host service address once at startup.
export function pullHostIndex() {
  try {
    fetch('/dsh-tts-api/index-config')
      .then((r) => r.json().catch(() => null))
      .then((d) => {
        try {
          const srv = (d && d.index) || {};
          if (typeof srv.baseUrl === 'string' && srv.baseUrl !== '') {
            if (shared.index.baseUrl !== srv.baseUrl) {
              shared.index.baseUrl = srv.baseUrl;
              notify();
            }
          }
        } catch (e) {}
      })
      .catch(() => {});
  } catch (e) {}
}

// Pull the Host CosyVoice service address once at startup.
export function pullHostCosy() {
  try {
    fetch('/dsh-tts-api/cosy-config')
      .then((r) => r.json().catch(() => null))
      .then((d) => {
        try {
          const srv = (d && d.cosy) || {};
          if (typeof srv.baseUrl === 'string' && srv.baseUrl !== '') {
            if (shared.cosy.baseUrl !== srv.baseUrl) {
              shared.cosy.baseUrl = srv.baseUrl;
              notify();
            }
          }
        } catch (e) {}
      })
      .catch(() => {});
  } catch (e) {}
}

// Pull the Host GPT-SoVITS service address once at startup.
export function pullHostGsv() {
  try {
    fetch('/dsh-tts-api/gsv-config')
      .then((r) => r.json().catch(() => null))
      .then((d) => {
        try {
          const srv = (d && d.gsv) || {};
          if (typeof srv.baseUrl === 'string' && srv.baseUrl !== '') {
            if (shared.gsv.baseUrl !== srv.baseUrl) {
              shared.gsv.baseUrl = srv.baseUrl;
              notify();
            }
          }
        } catch (e) {}
      })
      .catch(() => {});
  } catch (e) {}
}

export async function pullHostBreeze(signal?: AbortSignal): Promise<void> {
  try {
    const response = await fetch('/dsh-tts-api/breeze-config', { signal });
    const value = await response.json();
    if (!signal?.aborted && response.ok && value.breeze?.baseUrl) {
      shared.breeze.baseUrl = value.breeze.baseUrl;
      notify();
    }
  } catch {
    /* An unavailable Host must not overwrite browser preferences. */
  }
}

export function mount(): void {
  loadSettings();
  try {
    if (typeof window !== 'undefined')
      window.__dshTtsSettings = {
        get: () => ({
          autoRead: shared.autoRead,
          voice: shared.voice,
          provider: shared.provider,
          browser: { ...shared.browser },
          breeze: { ...shared.breeze },
          rawMarkdown: shared.rawMarkdown,
          prosody: { ...shared.prosody },
          index: Object.assign({}, shared.index),
          cosy: Object.assign({}, shared.cosy),
          gsv: Object.assign({}, shared.gsv),
          cloud: Object.assign({}, shared.cloud),
          notify: Object.assign({}, shared.notify),
          preprocess: shared.preprocess,
        }),
        save: saveSettings,
        reset: resetSettings,
      };
  } catch (e) {}
  try {
    if (typeof window !== 'undefined')
      window.__dshTtsPreprocess = {
        rules: () => shared.preprocess,
        set: (rules) => {
          shared.preprocess = rules;
        },
        apply: (text) => applyPreprocess(text),
        plain: (text) => plainText(text),
        valid: (rule) => !!compilePreprocessRule(rule),
      };
  } catch (e) {}
  try {
    if (typeof window !== 'undefined')
      window.__dshTtsArchive = {
        sync: (ids) => syncArchivedSessions(ids),
        isArchived: (id) => isArchivedSession(id),
        canRead: (id) => canReadSession(id),
        archived: () => [...shared.archivedSessionIds],
        readSessionId: () => shared.readSessionId,
        speaking: () => shared.speaking,
      };
  } catch (e) {}
}
