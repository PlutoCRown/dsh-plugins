import type { ClientEnvironment } from './client-types.js';

import { z } from 'zod';
import {
  devicesSchema,
  injectedSchema,
  pairingStatusSchema,
  type PairingStatus,
} from './schema.js';
export type { PairingStatus } from './schema.js';
type Action =
  | 'start'
  | 'helper'
  | 'helper-close'
  | 'path'
  | 'pick'
  | 'settings';
export interface PairingSnapshot {
  status?: PairingStatus;
  pending?: Action;
  error: string;
  now: number;
}
type Transport = Omit<ClientEnvironment, 'document'>;

/** Owns one dialog's requests and QR; React subscribes to immutable snapshots. */
export class PairingSession {
  snapshot: PairingSnapshot;
  private listeners = new Set<(snapshot: PairingSnapshot) => void>();
  private controller: AbortController;
  private timer?: number;
  private closed = false;
  private revision = 0;
  private pollError = false;
  private ownedId?: string;
  private helperId?: string;
  private cancelled = new Set<string>();

  constructor(
    readonly sessionId: string,
    private env: Transport,
    private t: (
      key: string,
      values?: Record<string, string | number>,
    ) => string,
  ) {
    this.controller = new env.AbortController();
    this.snapshot = { error: '', now: env.now() };
  }
  subscribe(listener: (snapshot: PairingSnapshot) => void): () => void {
    if (this.closed) return () => {};
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private update(patch: Partial<PairingSnapshot>): void {
    if (this.closed) return;
    this.snapshot = { ...this.snapshot, ...patch, now: this.env.now() };
    for (const listener of this.listeners) listener(this.snapshot);
  }
  private clearTimer(): void {
    if (this.timer !== undefined) this.env.clearTimeout(this.timer);
    this.timer = undefined;
  }
  private cancelOwned(id?: string, action = 'cancel'): void {
    if (!id || this.cancelled.has(id)) return;
    this.cancelled.add(id);
    void this.env
      .fetch('api/adb-connect/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: this.sessionId, id }),
        keepalive: true,
      })
      .catch(() => {});
  }
  private async api<T>(
    action: string,
    schema: z.ZodType<T>,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const query = new this.env.URLSearchParams({
      session_id: this.sessionId,
    });
    const response = await this.env.fetch(
      `api/adb-connect/${action}${body ? '' : `?${query}`}`,
      {
        cache: 'no-store',
        // A late helper response must be read so its private listener can be released.
        ...(action === 'helper' || action === 'helper-close'
          ? { keepalive: true }
          : { signal: this.controller.signal }),
        ...(body
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                ...body,
                session_id: this.sessionId,
              }),
            }
          : {}),
      },
    );
    const info = { action, status: response.status };
    if (response.status === 404)
      throw new Error(this.t('routeMissing', info));
    const value: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const detail = z.object({ error: z.string() }).safeParse(value);
      throw new Error(
        detail.success ? detail.data.error : this.t('requestFailed', info),
      );
    }
    const result = schema.safeParse(value);
    if (!result.success) throw new Error(this.t('invalidResponse', info));
    return result.data;
  }
  devices() {
    return this.api('devices', devicesSchema);
  }
  injectDevice(endpoint: string) {
    return this.api('inject', injectedSchema, { endpoint });
  }
  async refresh(): Promise<void> {
    if (this.closed || this.snapshot.pending) return;
    this.clearTimer();
    const ticket = this.revision;
    try {
      const status = await this.api('status', pairingStatusSchema);
      if (ticket === this.revision) {
        this.update({ status, ...(this.pollError ? { error: '' } : {}) });
        this.pollError = false;
      }
    } catch (error) {
      if (ticket === this.revision) {
        this.pollError = true;
        this.update({
          error:
            error instanceof Error ? error.message : this.t('unavailable'),
        });
      }
    }
    if (!this.closed && ticket === this.revision && !this.snapshot.pending)
      this.timer = this.env.setTimeout(() => {
        void this.refresh();
      }, 1000);
  }
  async action(
    name: Action,
    body: Record<string, unknown> = {},
  ): Promise<void> {
    if (this.closed || this.snapshot.pending) return;
    this.revision++;
    this.pollError = false;
    this.clearTimer();
    this.update({ pending: name, error: '' });
    try {
      const result = await this.api(name, pairingStatusSchema, body);
      if (name === 'helper' || name === 'helper-close') {
        this.helperId = result.helper?.id;
        if (this.closed) this.cancelOwned(this.helperId, 'helper-close');
      }
      if (name === 'start' || name === 'helper') {
        this.ownedId = result.session?.id;
        // A server may finish a start after the client has already closed.
        if (this.closed) this.cancelOwned(this.ownedId);
      }
      if (!this.closed) this.update({ status: result });
    } catch (error) {
      this.update({
        error: error instanceof Error ? error.message : this.t('unavailable'),
      });
    } finally {
      if (!this.closed) {
        this.update({ pending: undefined });
        void this.refresh();
      }
    }
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearTimer();
    this.controller.abort();
    this.listeners.clear();
    // Never cancel an ID merely observed by polling or belonging to another dialog.
    this.cancelOwned(this.ownedId);
    this.cancelOwned(this.helperId, 'helper-close');
  }
}
