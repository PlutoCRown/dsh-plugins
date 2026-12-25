import { z } from 'zod';
export const volumeSchema = z.int().min(0).max(100);
export const selectionSchema = z.object({
  targetSession: z.string(),
  customWake: z.boolean(),
  continuous: z.boolean(),
  bargeIn: z.boolean(),
  dialogueLights: z.boolean(),
  breezeAutoStart: z.boolean(),
  breezeVolume: volumeSchema,
  takeover: z.boolean(),
});
export const takeoverSchema = z.strictObject({
  sessionId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
  takeover: z.boolean(),
});
export const publicSettingsSchema = selectionSchema.extend({
  enabled: z.boolean(),
  tokenSet: z.boolean(),
  bindHost: z.string(),
  port: z.int(),
  advertiseHost: z.string(),
  peerAddress: z.string(),
});
export const transportSchema = z.object({
  wakeState: z.enum(['offline', 'original', 'applying', 'active', 'error']),
  listening: z.boolean(),
  connected: z.boolean(),
  ready: z.boolean(),
  clientVersion: z.string(),
  model: z.string(),
  rom: z.string(),
  mic: z.string(),
  playing: z.string(),
  lastSeen: z.number().nullable(),
  error: z.string(),
});
export const statusSchema = transportSchema.extend({
  ...selectionSchema.shape,
  speakerVolume: volumeSchema.nullable(),
  breezeState: z.enum(['idle', 'starting', 'running']),
  followupState: z.enum([
    'off',
    'listening',
    'playing',
    'duplex',
    'waiting',
    'error',
  ]),
  lightsError: z.boolean(),
  busy: z.boolean(),
  lastText: z.string(),
  lastSession: z.string(),
  lastResult: z.string(),
  received: z.int(),
  delivered: z.int(),
});
