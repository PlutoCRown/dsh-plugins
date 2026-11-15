// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
import ChevronDownGlyph from './icons/chevron-down.svg?react';
import UploadGlyph from './icons/upload.svg?react';
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import * as React from 'react';
import { Menu, Switch } from '@deepseek-ai/dsh-client-ui-primitives';
import { t } from './i18n.js';

export function TtsRange({ value, min, max, step, onChange, format, label }: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange(value: number): void;
  format(value: number): string;
  label?: string;
}) {
  return (
    <div className="dsh-tts-slider">
      <input type="range" aria-label={label} min={min} max={max} step={step}
        value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <div className="dsh-tts-slider-scale">
        <span className="dsh-tts-slider-end">{format(min)}</span>
        <span className="dsh-tts-slider-spacer" />
        <span className="dsh-tts-slider-end">{format(max)}</span>
        <span className="dsh-tts-slider-value">{format(value)}</span>
      </div>
    </div>
  );
}

export function ProviderPanel({ title, description, status, children }: {
  title: React.ReactNode;
  description?: React.ReactNode;
  status?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="dsh-tts-module dsh-tts-module-stack dsh-tts-controls">
      <div className="dsh-tts-module-info">
        <div className="dsh-tts-module-title">
          <StatusDot state={status} />
          {title}
        </div>
        {description ? (
          <div className="dsh-tts-module-desc">{description}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export function SettingsField({ label, note, required, children }: {
  label: React.ReactNode;
  note?: React.ReactNode;
  required?: boolean;
  children?: React.ReactNode;
}) {
  const labelId = React.useId();
  return (
    <div className="dsh-tts-field">
      <div className="dsh-tts-controls-row">
        <span id={labelId} className="dsh-tts-controls-label">
          {label}
          {required ? (
            <span className="dsh-tts-req" aria-hidden="true">*</span>
          ) : null}
        </span>
        <div className="dsh-tts-control" role="group" aria-labelledby={labelId}>
          {children}
        </div>
      </div>
      {note ? <div className="dsh-tts-note">{note}</div> : null}
    </div>
  );
}

// Dropdowns and switches use DSH's own Menu and Switch.
// options: [[value, label, hint?], …]
export function TtsSelect(props) {
  const options = props.options || [];
  const [open, setOpen] = React.useState(false);
  const current = options.find(
    (option) => String(option[0]) === String(props.value),
  );
  const label = current ? current[1] : props.placeholder || '';
  return (
    <div
      className={
        'dsh-tts-dd' +
        (props.wide ? ' dsh-tts-dd-wide' : '') +
        (props.className ? ' ' + props.className : '')
      }
    >
      <Menu
        open={open}
        portal
        align="end"
        selectedId={current ? String(current[0]) : undefined}
        items={options.map((option) => ({
          id: String(option[0]),
          label: option[2] ? (
            <span className="dsh-tts-dd-item-text">
              {option[1]}
              <span className="dsh-tts-dd-item-hint">{option[2]}</span>
            </span>
          ) : (
            option[1]
          ),
        }))}
        onClose={() => setOpen(false)}
        onSelect={(id) => {
          setOpen(false);
          const picked = options.find(
            (option) => String(option[0]) === id,
          );
          if (
            picked &&
            String(picked[0]) !== String(props.value) &&
            props.onChange
          )
            props.onChange(picked[0], picked);
        }}
        anchor={
          <button
            type="button"
            className="dsh-tts-dd-trigger"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={props.label || undefined}
            disabled={props.disabled ? true : undefined}
            title={props.title || label}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="dsh-tts-dd-label">{label}</span>
            <ChevronDownGlyph />
          </button>
        }
      />
    </div>
  );
}

export function TtsSwitch(props) {
  return (
    <Switch
      checked={!!props.checked}
      disabled={props.disabled ? true : undefined}
      label={props.label || props.title || ''}
      title={props.title}
      className={props.className}
      onChange={(next) => {
        if (props.onChange) props.onChange(next);
      }}
    />
  );
}

// label + optional hint on the left, switch on the right
export const switchRow = (label, desc, checked, onChange, labelText) => (
  <div className="dsh-tts-switch-row">
    <div className="dsh-tts-switch-row-text">
      <div className="dsh-tts-switch-row-label">{label}</div>
      {desc ? <div className="dsh-tts-switch-row-desc">{desc}</div> : null}
    </div>
    <TtsSwitch
      checked={checked}
      onChange={onChange}
      label={labelText || label}
    />
  </div>
);

// ---------- upload zone ----------
// Replaces the raw <input type=file>: a full-width dashed drop zone that
// opens the file dialog on click AND accepts a dragged file. One shared
// component for every provider's reference-audio upload.
export const AUDIO_UPLOAD_EXTS = ['wav', 'mp3', 'flac', 'm4a', 'ogg'];

export const UploadZone = (props) => {
  const [drag, setDrag] = React.useState(false);
  const [bad, setBad] = React.useState('');
  const inputRef = React.useRef(null);
  const openPicker = () => {
    if (props.busy) return;
    if (inputRef.current) inputRef.current.click();
  };
  const take = (file) => {
    setBad('');
    if (!file) return;
    const ext = String(file.name || '')
      .split('.')
      .pop()
      .toLowerCase();
    if (AUDIO_UPLOAD_EXTS.indexOf(ext) < 0) {
      setBad(t('upload.drop.bad').replace('{name}', file.name || ''));
      return;
    }
    if (props.onFile) props.onFile(file);
  };
  return (
    <div
      className={
        'dsh-tts-dropzone' +
        (drag ? ' dsh-tts-dropzone-drag' : '') +
        (props.busy ? ' dsh-tts-dropzone-busy' : '')
      }
      role="button"
      tabIndex={0}
      aria-label={props.label}
      aria-disabled={props.busy ? 'true' : 'false'}
      onClick={openPicker}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        openPicker();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!props.busy) setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDrag(false);
        if (props.busy) return;
        const files = e.dataTransfer && e.dataTransfer.files;
        take(files && files[0]);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept={props.accept}
        className="dsh-tts-hidden"
        disabled={!!props.busy}
        onChange={(e) => {
          const f = e.target.files && e.target.files[0];
          take(f);
          try {
            e.target.value = '';
          } catch (err) {}
        }}
      />
      <UploadGlyph />
      <span className="dsh-tts-dropzone-text">
        {props.busy ? props.busyText : t('upload.drop')}
      </span>
      {bad ? <span className="dsh-tts-dropzone-bad">{bad}</span> : null}
    </div>
  );
};

// ---------- provider status dot ----------
// Tiny liveness dot next to each provider card title. Fed by the light
// probe (connectivity only, no synthesis) that runs when the voice panel
// opens, and refreshed by full "Run diagnostics" runs.
export const STATUS_KEYS = [
  'edge',
  'breeze',
  'index',
  'cosy',
  'cloud',
  'gsv',
];

export const providerStatusKey = (p) =>
  ({
    browser: 'browser',
    'edge-tts': 'edge',
    breeze: 'breeze',
    'index-tts2': 'index',
    cosyvoice: 'cosy',
    'google-cloud-tts': 'cloud',
    'gpt-sovits': 'gsv',
  })[p] || 'edge';

export const providerStatusFromChecks = (checks) => {
  const byId = {} as Record<string, any>;
  (checks || []).forEach((c) => {
    byId[c.id] = c;
  });
  const cls = (id) => {
    const c = byId[id];
    if (!c) return 'unset';
    if (c.cls === 'ok') return 'ok';
    if (c.cls === 'warn') return 'warn';
    if (c.cls === 'skip' || c.cls === 'voice') return 'unset';
    return 'fail';
  };
  const out = {} as Record<string, any>;
  STATUS_KEYS.forEach((k) => {
    out[k] = 'unset';
  });
  out.edge = cls('edge');
  out.breeze = cls('breeze-server');
  out.index = cls('index-server');
  out.cosy = cls('cosy-server');
  out.cloud = cls('cloud');
  out.gsv = cls('gsv-server');
  return out;
};

export const StatusDot = (props) => {
  const st = props.state || 'unset';
  const tip =
    st === 'ok'
      ? t('status.ok')
      : st === 'warn'
        ? t('status.warn')
        : st === 'fail'
          ? t('status.fail')
          : t('status.unset');
  return <span className="dsh-tts-dot" data-st={st} title={tip} />;
};

// ---------- unified text input ----------
// One control for every free-text field: official focus ring
// (--dsw-focus-ring-*), a clear (×) button when non-empty, an error
// state, and an optional trailing `suffix` (e.g. a save/fetch action
// button). Replaces the ad-hoc <input class="dsh-tts-controls-input"> spread
// across speech engines and preprocessing so the look, focus, and
// clear affordance are identical everywhere.
export const TextInput = (props) => {
  const {
    value,
    onChange,
    placeholder,
    type,
    error,
    clearable,
    suffix,
    className,
    style,
    ...rest
  } = props;
  const [focus, setFocus] = React.useState(false);
  const cls =
    'dsh-tts-textin' +
    (focus ? ' focus' : '') +
    (error ? ' error' : '') +
    (className ? ' ' + className : '');
  return (
    <div className={cls} style={style}>
      <input
        {...Object.assign(
          {
            className: 'dsh-tts-textin-input',
            value: value == null ? '' : value,
            placeholder: placeholder,
            type: type || 'text',
            onChange: (e) => {
              if (onChange) onChange(e.target.value);
            },
            onFocus: () => setFocus(true),
            onBlur: () => setFocus(false),
          },
          rest,
        )}
      />
      {clearable !== false && value ? (
        <button
          type="button"
          className="dsh-tts-textin-clear"
          title={t('input.clear')}
          aria-label={t('input.clear')}
          onClick={() => {
            if (onChange) onChange('');
          }}
        >
          {'×'}
        </button>
      ) : null}
      {suffix ? (
        <div className="dsh-tts-textin-suffix">{suffix}</div>
      ) : null}
    </div>
  );
};
