import { z } from 'zod';

export const messageModeSchema = z.enum(['steer', 'followup']);
export type MessageMode = z.infer<typeof messageModeSchema>;
export const settingsSchema = z.object({
  adb_path: z.string().optional(),
  message_mode: messageModeSchema.default('followup'),
});
export type SavedSettings = z.infer<typeof settingsSchema>;
export const connectionSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  message_mode: messageModeSchema.default('followup'),
  device: z.object({
    endpoint: z.string(),
    adb_path: z.string(),
    transport_state: z.literal('device'),
    model: z.string().optional(),
    manufacturer: z.string().optional(),
    android: z.string().optional(),
  }),
  observed_at: z.string(),
  notification: z.enum([
    'dispatching',
    'accepted',
    'failed',
    'interrupted',
    'cancelled',
  ]),
});
export type ConnectionEvent = z.infer<typeof connectionSchema>;
export const savedStateSchema = z.object({
  events: z.array(connectionSchema),
});
export const pairingStatusSchema = z.object({
  adb_available: z.boolean(),
  adb_path: z.string().nullable(),
  picker_available: z.boolean(),
  message_mode: messageModeSchema,
  session: z
    .object({
      id: z.string(),
      session_id: z.string(),
      name: z.string(),
      state: z.enum([
        'waiting',
        'pairing',
        'connecting',
        'connected',
        'cancelled',
        'expired',
        'error',
      ]),
      expires_at: z.number(),
      adb_path: z.string(),
      detail: z.string(),
    })
    .nullable(),
  connection: connectionSchema.nullable(),
});
export type PairingStatus = z.infer<typeof pairingStatusSchema>;
