import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ScanReport } from './scanner.js';

export type LocalizedText = string | Record<string, string>;
export interface PackageManifest {
  name?: string;
  version?: string;
  description?: string;
  dependencies?: Record<string, string>;
  dsh?: {
    bundle?: { patch: string | string[] };
    client?: unknown;
    profile?: { bundles?: string[] };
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
  startedBundles?: string[];
}
export interface Occurrence {
  scope: 'global' | 'preset' | 'bundle' | 'bundle-declaration';
  id: string | null;
  enabled?: boolean;
  preset?: string;
  bundle?: string;
}
export interface PluginRecord {
  id: string;
  specifier: string;
  packageName: string;
  version: string;
  packageDir: string;
  title: string;
  description: string;
  thirdParty: boolean;
  client: boolean;
  bundle: boolean;
  occurrences: Occurrence[];
  metadataError?: string;
}
export interface Catalog {
  generatedAt: string;
  profile: string | null;
  plugins: PluginRecord[];
  diagnostics: { specifier?: string; message: string }[];
  policy: string;
}
export interface Snapshot {
  catalog: Catalog;
  reports: Record<string, ScanReport>;
  cache: { restored: number; total: number; scansPerformed: number };
}
export interface HostContext {
  baseUrl?: string;
  get(name: 'pluginPackages'): PackageService | undefined;
  get(name: 'profileContext'): ProfileContext | undefined;
  get(name: 'agentPresets'):
    | {
        compositionInventory(): Promise<
          {
            id: string;
            rows?: {
              moduleName: string;
              entryId?: string;
              id?: string;
              enabled?: boolean;
            }[];
          }[]
        >;
      }
    | undefined;
  loader: {
    entries(): Iterable<{
      id: string;
      options: { name: string; group?: boolean };
      disabled: boolean;
      parent?: { tree?: { ctx?: { baseUrl?: string } } };
    }>;
  };
  on(event: string, listener: () => void): unknown;
  effect(callback: () => () => void, label?: string): unknown;
  webServer: {
    register(route: {
      kind: 'prefix';
      path: string;
      handler(req: IncomingMessage, res: ServerResponse): Promise<void>;
    }): () => void;
  };
  connection: { requestRejection(req: IncomingMessage): unknown };
  logger?: { warn(message: string, ...args: unknown[]): void };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
