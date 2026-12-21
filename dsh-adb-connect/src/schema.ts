import { z } from 'zod';

export const messageModeSchema = z.enum([
  'none',
  'inject',
  'followup',
  'steer',
]);
export type MessageMode = z.infer<typeof messageModeSchema>;
export const settingsSchema = z.object({
  adb_path: z.string().optional(),
  message_mode: messageModeSchema.default('followup'),
});
export type SavedSettings = z.infer<typeof settingsSchema>;
export const endpointSchema = z
  .string()
  .max(512)
  .regex(/^[^\s\x00-\x1f\x7f]+$/);
const listedDeviceSchema = z.object({
  endpoint: endpointSchema,
  model: z.string().max(120).optional(),
});
export const devicesSchema = z.array(listedDeviceSchema);
export type ListedDevice = z.infer<typeof listedDeviceSchema>;
export const injectedSchema = z.object({ injected: z.literal(true) });
const deviceSchema = listedDeviceSchema.extend({
  adb_path: z.string(),
  transport_state: z.literal('device'),
  manufacturer: z.string().optional(),
  android: z.string().optional(),
});
export type DeviceInfo = z.infer<typeof deviceSchema>;
export const connectionSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  message_mode: messageModeSchema.default('followup'),
  device: deviceSchema,
  observed_at: z.string(),
  notification: z.enum([
    'skipped',
    'dispatching',
    'accepted',
    'failed',
    'interrupted',
    'cancelled',
  ]),
});
export type ConnectionEvent = z.infer<typeof connectionSchema>;
export type DeviceMessage =
  | ConnectionEvent
  | (Pick<ConnectionEvent, 'id' | 'session_id' | 'device' | 'observed_at'> & {
      message_mode: 'inject';
    });
export const savedStateSchema = z.object({
  events: z.array(connectionSchema),
});
export const lanAddress = z
  .ipv4()
  .refine((ip) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip));
export const helperSchema = z
  .object({
    id: z.uuid(),
    address: lanAddress,
    addresses: z.array(lanAddress),
    url: z
      .string()
      .regex(/^http:\/\/[0-9.]+:\d{1,5}\/[a-f0-9]{48}\/adb-connect\.apk$/),
    qr: z.string().startsWith('data:image/svg+xml;base64,'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    expires_at: z.number(),
  })
  .refine(
    (info) =>
      info.url.startsWith('http://' + info.address + ':') &&
      info.addresses.includes(info.address),
  );
export type HelperInfo = z.infer<typeof helperSchema>;

export const pairingStatusSchema = z.object({
  helper: helperSchema.optional(),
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
      mdns_unavailable: z.boolean().optional(),
    })
    .nullable(),
  connection: connectionSchema.nullable(),
});
export type PairingStatus = z.infer<typeof pairingStatusSchema>;
