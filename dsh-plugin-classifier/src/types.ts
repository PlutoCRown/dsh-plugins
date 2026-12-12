import { z } from 'zod';
import type { ScanReport } from './scanner.js';

export type LocalizedText = string | Record<string, string>;
export interface PackageManifest {
  name?: string;
  version?: string;
  description?: string;
  dsh?: {
    bundle?: { patch: string | string[] };
    client?: unknown;
  };
}
export interface ResolvedPackage {
  name: string;
  version?: string;
  dir: string;
  manifestPath: string;
  manifest: PackageManifest;
}
export interface PackageService {
  packageOf(specifier: string, base?: string): ResolvedPackage | undefined;
  metaOf(
    specifier: string,
    base?: string,
  ):
    | { title?: LocalizedText; description?: LocalizedText; error?: string }
    | undefined;
}
export interface ProfileContext {
  home?: string;
  name?: string;
  dir?: string;
  installAnchor?: string;
}

export const sessionIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const pluginIdSchema = z.string().regex(/^[a-f0-9]{20}$/);
const occurrenceSchema = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('global'), id: z.string() }),
  z.object({ scope: z.literal('preset'), preset: z.string() }),
]);
export type Occurrence = z.infer<typeof occurrenceSchema>;
const pluginSchema = z.object({
  id: pluginIdSchema,
  specifier: z.string(),
  packageName: z.string(),
  version: z.string(),
  packageDir: z.string(),
  title: z.string(),
  description: z.string(),
  thirdParty: z.boolean(),
  client: z.boolean(),
  bundle: z.boolean(),
  occurrences: z.array(occurrenceSchema),
  metadataError: z.string().optional(),
});
export type PluginRecord = z.infer<typeof pluginSchema>;
export const catalogSchema = z.object({
  sessionId: sessionIdSchema,
  preset: z.string().nullable(),
  generatedAt: z.string(),
  profile: z.string().nullable(),
  plugins: z.array(pluginSchema),
  diagnostics: z.array(
    z.object({ specifier: z.string().optional(), message: z.string() }),
  ),
  policy: z.string(),
});
export type Catalog = z.infer<typeof catalogSchema>;

const locationSchema = z.object({
  file: z.string(),
  line: z.int().positive(),
  column: z.number().optional(),
  side: z.enum(['host', 'client', 'configuration', 'resource']).optional(),
});
const evidenceSchema = z.looseObject({
  location: locationSchema.optional(),
  name: z.string().nullable().optional(),
  confidence: z.enum(['static', 'possible', 'declaration']).optional(),
  api: z.string().optional(),
  kind: z.string().optional(),
  note: z.string().optional(),
  message: z.string().optional(),
});
const skillSchema = evidenceSchema.extend({
  path: z.string().optional(),
  expression: z.string().optional(),
  moduleName: z.string().optional(),
  field: z.string().optional(),
  enabled: z
    .union([z.literal(false), z.literal('conditional-or-enabled')])
    .optional(),
  mounted: z.literal('unknown').optional(),
});
export const reportSchema: z.ZodType<ScanReport> = z.object({
  toolDefinitions: z.array(
    evidenceSchema.extend({
      name: z.string(),
      description: z.string().optional(),
      location: locationSchema,
      confidence: z.literal('static'),
      conditional: z.boolean(),
      evidence: z.array(
        z.object({
          location: locationSchema,
          registration: locationSchema,
          conditional: z.boolean(),
        }),
      ),
    }),
  ),
  promptOperations: z.array(
    evidenceSchema.extend({
      api: z.string(),
      kind: z.enum(['registration', 'hook', 'context-operation']),
      confidence: z.enum(['static', 'possible', 'declaration']),
      location: locationSchema,
      event: z.string().optional(),
    }),
  ),
  uiSlots: z.array(
    evidenceSchema.extend({
      slot: z.string(),
      location: locationSchema,
      confidence: z.literal('static'),
      conditional: z.boolean(),
      registrationId: z
        .union([z.string(), z.number(), z.boolean(), z.null()])
        .optional(),
    }),
  ),
  skillDefinitions: z.array(skillSchema),
  skillProviders: z.array(skillSchema),
  packagedSkills: z.array(skillSchema),
  skillRoots: z.array(skillSchema),
  otherEffects: z.array(
    evidenceSchema.extend({
      kind: z.string(),
      api: z.string(),
      location: locationSchema,
      event: z.string().optional(),
      path: z.string().optional(),
      method: z.string().optional(),
      routeKind: z.string().optional(),
      service: z.string().optional(),
      action: z.string().optional(),
      keyName: z.string().optional(),
      detail: z.string().optional(),
      targets: z.array(z.string()).optional(),
    }),
  ),
  unresolved: z.array(
    evidenceSchema.extend({
      kind: z.string(),
      message: z.string(),
      location: locationSchema,
    }),
  ),
  scannedFiles: z.array(
    z.object({
      file: z.string(),
      side: z.enum(['host', 'client']),
      bytes: z.number(),
    }),
  ),
  errors: z.array(z.object({ file: z.string(), message: z.string() })),
  coverage: z.object({
    mode: z.literal('static'),
    executesPlugin: z.literal(false),
    includesDisabledCode: z.literal(true),
    completeness: z.literal('partial'),
    limitations: z.array(z.string()),
    knownToolCount: z.number(),
    unknownToolRegistrations: z.number(),
    scannedBytes: z.number(),
    note: z.string().optional(),
  }),
});

export const snapshotSchema = z.object({
  catalog: catalogSchema,
  reports: z.record(pluginIdSchema, reportSchema),
  cache: z.object({
    restored: z.int(),
    total: z.int(),
    scansPerformed: z.int(),
  }),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

interface SessionAgent {
  session: { id: string };
  ctx: object;
}
export interface HostContext {
  baseUrl?: string;
  get(name: 'pluginPackages'): PackageService;
  get(name: 'profileContext'): ProfileContext | undefined;
  get(name: 'agentPresets'):
    | {
        inspectCompositions(context: object): {
          id: string;
          modules: {
            moduleName: string;
            baseUrl?: string;
            useHostBase: boolean;
          }[];
        }[];
      }
    | undefined;
  agents: { get(sessionId: string): SessionAgent | undefined };
  sessionController: {
    resolveAgent(
      sessionId: string,
    ): Promise<{ agent?: SessionAgent; error?: unknown }>;
  };
  loader: {
    entries(): Iterable<{
      id: string;
      options: { name: string; group?: boolean };
      disabled: boolean;
      fiber?: { state: number };
      parent?: { tree?: { ctx?: { baseUrl?: string } } };
    }>;
  };
  effect(callback: () => () => void, label?: string): unknown;
  connection: {
    fetch: {
      register(route: {
        path: string;
        methods: readonly ['GET'];
        requestBody: 'buffered';
        fetch(request: Request): Promise<Response>;
      }): () => void;
    };
  };
  logger?: { warn(message: string, ...args: unknown[]): void };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
