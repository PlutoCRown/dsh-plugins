import * as React from 'react';
import {
  deliveryModes,
  eventKeyPattern,
  renderTemplate,
  type EventMapping,
} from './event-templates.js';

interface Props {
  t(key: string): string;
  mappings: EventMapping[] | undefined;
  gatewayStatus?: Record<string, { state: string; checkedAt: number }>;
  busy: boolean;
  save(
    mappings: EventMapping[],
    done: () => void,
    report: (message: string) => void,
  ): void;
}

export function EventMappingsPanel({
  t,
  mappings,
  busy,
  save,
  gatewayStatus,
}: Props) {
  const [draft, edit] = React.useState<EventMapping | null>(null);
  const [original, select] = React.useState<EventMapping | null>(null);
  const [deleting, confirmDelete] = React.useState(false);
  const [error, report] = React.useState('');
  const field = React.useRef<HTMLTextAreaElement>(null);
  const open = (mapping: EventMapping | null) => {
    report('');
    select(mapping?.key ? mapping : null);
    edit(mapping);
    confirmDelete(false);
  };
  if (!mappings) return <p role="status">{t('eventReload')}</p>;
  if (!draft)
    return (
      <section className="pcm-read">
        <div className="pcm-heading">
          <p>{t('eventHint')}</p>
          <button
            type="button"
            className="pcm-primary"
            disabled={busy || mappings.length >= 100}
            onClick={() =>
              open({ key: '', template: '', mode: 'context-only' })
            }
          >
            {t('addEvent')}
          </button>
        </div>
        {mappings.length > 0 && (
          <div className="pcm-card">
            {mappings.map((item) => (
              <div key={item.key} className="pcm-row">
                <button
                  type="button"
                  className="pcm-fold pcm-mapping"
                  onClick={() => open(item)}
                >
                  <span>
                    <code>{item.key}</code>
                    <small>{item.template}</small>
                    {item.gateway && (
                      <small>
                        {t('gatewayInput')} ·{' '}
                        {t(
                          'gateway' +
                            (gatewayStatus?.[item.key]?.state ?? 'inactive'),
                        )}
                        {gatewayStatus?.[item.key] &&
                          ' · ' +
                            new Date(
                              gatewayStatus[item.key].checkedAt,
                            ).toLocaleTimeString()}
                      </small>
                    )}
                  </span>
                  <span className="pcm-summary">{t(item.mode)}</span>
                </button>
              </div>
            ))}
          </div>
        )}
        <details>
          <summary>{t('eventExample')}</summary>
          <p>{t('eventExampleHint')}</p>
          <code>{t('eventPayload')}</code>
          <p>{t('templateExample')}</p>
        </details>
      </section>
    );

  const invalidGateway =
    draft.gateway &&
    Object.values(draft.gateway).some(
      (value) => !/^[a-zA-Z0-9]{1,100}$/.test(value),
    );
  const invalidKey = !eventKeyPattern.test(draft.key);
  const duplicate =
    draft.key !== original?.key && mappings.some((m) => m.key === draft.key);
  const index = original
    ? mappings.findIndex((item) => item.key === original.key)
    : mappings.length;
  const current = mappings[index];
  const stale =
    original &&
    (current?.mode !== original.mode ||
      current?.template !== original.template ||
      JSON.stringify(current?.gateway) !== JSON.stringify(original.gateway));
  const submit = (mapping: EventMapping | null) => {
    const next = mappings.slice();
    if (mapping) next[index] = mapping;
    else next.splice(index, 1);
    save(next, () => open(null), report);
  };
  const entered = draft.key === 'occupancy.entered';
  const occupancy = entered || draft.key === 'occupancy.exited';
  const sample: Record<string, string> = {
    room: t(occupancy ? 'sampleRoom' : 'sampleHall'),
    device: t(occupancy ? 'sampleRadar' : 'sampleDoor'),
    ...(occupancy && {
      duration: '12',
      state: t(entered ? 'sampleOccupied' : 'sampleEmpty'),
      previousState: t(entered ? 'sampleEmpty' : 'sampleOccupied'),
    }),
    ...(draft.gateway && { count: '1' }),
    time: '18:30:00',
    timestamp: '2026-12-14 18:30:00+08:00',
    eventKey: draft.key,
  };
  const insert = (token: string) => {
    const input = field.current;
    if (!input) return;
    const { selectionStart, selectionEnd } = input;
    if (
      input.value.length + token.length - (selectionEnd - selectionStart) >
      input.maxLength
    )
      return;
    input.setRangeText(token, selectionStart, selectionEnd, 'end');
    input.focus();
    edit({ ...draft, template: input.value });
  };

  return (
    <fieldset className="pcm-fieldset pcm-read" disabled={busy}>
      <fieldset
        className="pcm-card pcm-editor"
        disabled={deleting || Boolean(stale)}
      >
        <label className="pcm-field">
          {t('eventKey')}
          <input
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="door.open"
            maxLength={100}
            value={draft.key}
            onChange={(e) => edit({ ...draft, key: e.target.value })}
          />
          {(duplicate || invalidKey) && (
            <small className={draft.key ? 'pcm-error' : ''}>
              {t(duplicate ? 'eventDuplicate' : 'eventKeyHint')}
            </small>
          )}
        </label>
        <label className="pcm-option">
          <span>
            {t('gatewayInput')}
            <small>{t('gatewayHint')}</small>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={Boolean(draft.gateway)}
            onChange={(e) =>
              edit({
                ...draft,
                gateway: e.target.checked
                  ? { ruleId: '', nodeId: '', counter: '' }
                  : undefined,
              })
            }
          />
        </label>
        {draft.gateway &&
          (['ruleId', 'nodeId', 'counter'] as const).map((field) => (
            <label className="pcm-field" key={field}>
              {t('gateway' + field)}
              <input
                autoComplete="off"
                maxLength={100}
                value={draft.gateway![field]}
                onChange={(e) =>
                  edit({
                    ...draft,
                    gateway: { ...draft.gateway!, [field]: e.target.value },
                  })
                }
              />
            </label>
          ))}
        <label className="pcm-field">
          {t('eventTemplate')}
          <textarea
            ref={field}
            rows={3}
            maxLength={1000}
            placeholder={t('templateExample')}
            value={draft.template}
            onChange={(e) => edit({ ...draft, template: e.target.value })}
          />
        </label>
        <div className="pcm-tokens">
          {Object.keys(sample).map((name) => {
            const token = '{{' + name + '}}';
            return (
              <button type="button" key={name} onClick={() => insert(token)}>
                <code>{token}</code>
              </button>
            );
          })}
        </div>
        <small>{t('tokenHint')}</small>
        <div className="pcm-example">
          <small>{t('eventPreview')}</small>
          <div>{renderTemplate(draft.template, sample) || '—'}</div>
        </div>
        <label className="pcm-field">
          {t('deliveryMode')}
          <select
            value={draft.mode}
            onChange={(e) => {
              const mode = deliveryModes.find(
                (value) => value === e.target.value,
              );
              if (mode) edit({ ...draft, mode });
            }}
          >
            {deliveryModes.map((mode) => (
              <option key={mode} value={mode}>
                {t(mode)}
              </option>
            ))}
          </select>
          <small>{t(draft.mode + 'Hint')}</small>
        </label>
      </fieldset>
      {error && (
        <p role="alert" className="pcm-error">
          {error}
        </p>
      )}
      {stale ? (
        <div className="pcm-actions">
          <p role="alert">{t('eventChanged')}</p>
          <button type="button" onClick={() => open(null)}>
            {t('cancel')}
          </button>
        </div>
      ) : deleting ? (
        <div className="pcm-actions">
          <p>{t('deleteHint')}</p>
          <button
            type="button"
            className="pcm-error"
            onClick={() => submit(null)}
          >
            {t('confirmDelete')}
          </button>
          <button type="button" onClick={() => confirmDelete(false)}>
            {t('cancel')}
          </button>
        </div>
      ) : (
        <div className="pcm-actions">
          <button
            type="button"
            className="pcm-primary"
            disabled={
              invalidGateway ||
              invalidKey ||
              duplicate ||
              !draft.template.trim()
            }
            onClick={() => submit(draft)}
          >
            {t('saveEvent')}
          </button>
          <button type="button" onClick={() => open(null)}>
            {t('cancel')}
          </button>
          {original && (
            <button
              type="button"
              className="pcm-error"
              onClick={() => confirmDelete(true)}
            >
              {t('deleteEvent')}
            </button>
          )}
        </div>
      )}
    </fieldset>
  );
}
