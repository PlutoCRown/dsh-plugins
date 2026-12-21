import type { ClientEnvironment } from './client-types.js';

import { z } from 'zod';
import { pairingStatusSchema, type PairingStatus } from './schema.js';
export type { PairingStatus } from './schema.js';
export interface PairingSnapshot {
  status?: PairingStatus;
  busy: boolean;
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
  private ownedId?: string;
  private helperId?: string;
  private cancelled = new Set<string>();

  constructor(
    readonly sessionId: string,
    private env: Transport,
  ) {
    this.controller = new env.AbortController();
    this.snapshot = { busy: false, error: '', now: env.now() };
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
  private async api(
    action: string,
    body?: Record<string, unknown>,
  ): Promise<PairingStatus> {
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
    const value: unknown = await response.json();
    if (!response.ok) {
      const detail = z.object({ error: z.string() }).safeParse(value);
      throw new Error(
        detail.success ? detail.data.error : '手机连接服务暂时不可用',
      );
    }
    return pairingStatusSchema.parse(value);
  }
  async refresh(): Promise<void> {
    if (this.closed || this.snapshot.busy) return;
    this.clearTimer();
    const ticket = this.revision;
    try {
      const status = await this.api('status');
      if (ticket === this.revision) this.update({ status });
    } catch (error) {
      if (ticket === this.revision)
        this.update({
          error:
            error instanceof Error ? error.message : '手机连接服务暂时不可用',
        });
    }
    if (!this.closed && ticket === this.revision && !this.snapshot.busy)
      this.timer = this.env.setTimeout(() => {
        void this.refresh();
      }, 1000);
  }
  async action(
    name:
      | 'start'
      | 'helper'
      | 'helper-close'
      | 'cancel'
      | 'path'
      | 'pick'
      | 'settings',
    body: Record<string, unknown> = {},
  ): Promise<void> {
    if (this.closed || this.snapshot.busy) return;
    this.revision++;
    this.clearTimer();
    this.update({ busy: true, error: '' });
    try {
      const result = await this.api(name, body);
      if (name === 'helper' || name === 'helper-close') {
        this.helperId = result.helper?.id;
        if (this.closed) this.cancelOwned(this.helperId, 'helper-close');
      }
      if (name === 'start' || name === 'helper') {
        this.ownedId = result.session?.id;
        // A server may finish a start after the client has already closed.
        if (this.closed) this.cancelOwned(this.ownedId);
      }
      if (!this.closed) this.update({ status: await this.api('status') });
    } catch (error) {
      this.update({
        error:
          error instanceof Error ? error.message : '手机连接服务暂时不可用',
      });
    } finally {
      if (!this.closed) {
        this.update({ busy: false });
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
