/** Static capability discovery. Reads JavaScript; never imports or executes an audited module. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'acorn';
import { LineCounter, parseDocument } from 'yaml';

export type AuditSide = 'host' | 'client' | 'configuration' | 'resource';
export type EvidenceConfidence = 'static' | 'possible' | 'declaration';
export interface AuditLocation {
  file: string;
  line: number;
  column?: number;
  side?: AuditSide;
}
export interface EvidenceBase {
  location?: AuditLocation;
  confidence?: EvidenceConfidence;
  name?: string | null;
  api?: string;
  kind?: string;
  note?: string;
  message?: string;
}
export interface ToolRegistrationEvidence {
  location: AuditLocation;
  registration: AuditLocation;
  conditional: boolean;
}
export interface ToolDefinitionEvidence extends EvidenceBase {
  name: string;
  description?: string;
  location: AuditLocation;
  confidence: 'static';
  conditional: boolean;
  evidence: ToolRegistrationEvidence[];
}
export interface PromptOperation extends EvidenceBase {
  api: string;
  location: AuditLocation;
  confidence: EvidenceConfidence;
  kind: 'registration' | 'hook' | 'context-operation';
  event?: string;
}
export interface UiSlotEvidence extends EvidenceBase {
  slot: string;
  registrationId?: string | number | boolean | null;
  location: AuditLocation;
  confidence: 'static';
  conditional: boolean;
}
export interface SkillEvidence extends EvidenceBase {
  path?: string;
  expression?: string;
  moduleName?: string;
  field?: string;
  enabled?: false | 'conditional-or-enabled';
  mounted?: 'unknown';
}
export interface OtherEffect extends EvidenceBase {
  kind: string;
  api: string;
  location: AuditLocation;
  event?: string;
  path?: string;
  method?: string;
  routeKind?: string;
  service?: string;
  action?: string;
  keyName?: string;
  targets?: string[];
  detail?: string;
}
export interface UnresolvedEvidence extends EvidenceBase {
  kind: string;
  message: string;
  location: AuditLocation;
}
export interface ScanError {
  file: string;
  message: string;
}
export interface ScannedFile {
  file: string;
  side: 'host' | 'client';
  bytes: number;
}
export interface ScanCoverage {
  mode: 'static';
  includesDisabledCode: true;
  executesPlugin: false;
  completeness: 'partial';
  limitations: string[];
  knownToolCount: number;
  unknownToolRegistrations: number;
  scannedBytes: number;
  note?: string;
}
export interface ScanReport {
  toolDefinitions: ToolDefinitionEvidence[];
  promptOperations: PromptOperation[];
  uiSlots: UiSlotEvidence[];
  otherEffects: OtherEffect[];
  unresolved: UnresolvedEvidence[];
  skillDefinitions: SkillEvidence[];
  skillProviders: SkillEvidence[];
  packagedSkills: SkillEvidence[];
  skillRoots: SkillEvidence[];
  scannedFiles: ScannedFile[];
  errors: ScanError[];
  coverage: ScanCoverage;
}
export interface ScanOptions {
  specifier?: string;
  hostEntry?: string;
  clientEntry?: string;
}

// Internal ESTree working shape. Fields are consumed only behind node.type guards.
// Unknown scalar payloads stay unknown until the scalar/AST guards below narrow them.
interface AstNode {
  type: string;
  loc: { start: { line: number; column: number } };
  name: string;
  value: unknown;
  source: AstNode;
  specifiers: AstNode[];
  properties: AstNode[];
  key: AstNode;
  local: AstNode;
  imported: AstNode;
  id: AstNode;
  init: AstNode;
  left: AstNode;
  right: AstNode;
  argument: AstNode;
  expression: AstNode | boolean;
  computed: boolean;
  params: AstNode[];
  param: AstNode;
  body: AstNode;
  callee: AstNode;
  arguments: AstNode[];
  expressions: AstNode[];
  quasis: AstNode[];
  operator: string;
  object: AstNode;
  property: AstNode;
  consequent: AstNode;
  alternate: AstNode;
  [key: string]: unknown;
}
type StaticScalar = string | number | boolean | null;
interface Binding {
  value?: AstNode;
  scope: Scope;
  api?: string;
  importedFrom?: unknown;
  parameter?: boolean;
  destructured?: (StaticScalar | undefined)[];
}
interface Scope {
  parent: Scope | null;
  bindings: Map<string, Binding>;
}
interface PackageManifest {
  name?: string;
  main?: string;
  exports?: unknown;
  dsh?: { client?: unknown; bundle?: { patch?: unknown } };
}
function asNode(value: unknown): AstNode | undefined {
  return value !== null &&
    typeof value === 'object' &&
    typeof (value as { type?: unknown }).type === 'string'
    ? (value as AstNode)
    : undefined;
}
function isScalar(value: unknown): value is StaticScalar {
  return (
    value === null || ['string', 'number', 'boolean'].includes(typeof value)
  );
}
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
function staticText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const JS = /\.(?:mjs|cjs|js)$/;
const PROMPT_HOOKS = new Set([
  'agent/pre-step',
  'agent/request',
  'system-prompt/assemble',
]);
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const MAX_FILES = 180;
const MAX_PACKAGE_BYTES = 48 * 1024 * 1024;

function children(node: AstNode | undefined | null): AstNode[] {
  const out: AstNode[] = [];
  for (const [key, value] of Object.entries(node ?? {})) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    if (Array.isArray(value)) {
      for (const child of value) {
        const nested = asNode(child);
        if (nested) out.push(nested);
      }
    } else {
      const nested = asNode(value);
      if (nested) out.push(nested);
    }
  }
  return out;
}
function walk(root: AstNode, visit: (node: AstNode) => void): void {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    visit(node);
    pending.push(...children(node));
  }
}
function propertyName(
  node: AstNode | undefined | null,
): StaticScalar | undefined {
  if (!node) return undefined;
  return node.type === 'Identifier'
    ? node.name
    : node.type === 'Literal' && isScalar(node.value)
      ? node.value
      : undefined;
}
function rootExport(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const result = rootExport(item);
      if (result) return result;
    }
    return undefined;
  }
  for (const key of ['import', 'node', 'default', 'browser', 'require']) {
    const result = rootExport((value as Record<string, unknown>)[key]);
    if (result) return result;
  }
  return undefined;
}
function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** Lexical bindings and modest constant propagation, deliberately without evaluating expressions. */
function createAnalysis(ast: AstNode) {
  const nodeScope = new WeakMap<AstNode, Scope>();
  const parents = new WeakMap<AstNode, AstNode | null>();
  const root: Scope = { parent: null, bindings: new Map() };
  const declare = (
    scope: Scope,
    pattern: AstNode | undefined,
    value: AstNode | undefined,
    extra: Partial<Binding> = {},
  ): void => {
    if (!pattern) return;
    if (pattern.type === 'Identifier')
      scope.bindings.set(pattern.name, { value, scope, ...extra });
    else if (pattern.type === 'AssignmentPattern')
      declare(scope, pattern.left, value ?? pattern.right, extra);
    else if (pattern.type === 'ObjectPattern')
      for (const prop of pattern.properties) {
        if (prop.type !== 'Property') continue;
        declare(scope, asNode(prop.value), value, {
          ...extra,
          destructured: [...(extra.destructured ?? []), propertyName(prop.key)],
        });
      }
    else if (pattern.type === 'RestElement')
      declare(scope, pattern.argument, value, extra);
  };
  function build(
    node: AstNode | undefined,
    scope: Scope,
    parent: AstNode | null,
  ): void {
    if (!node?.type) return;
    parents.set(node, parent);
    nodeScope.set(node, scope);
    if (node.type === 'ImportDeclaration') {
      for (const item of node.specifiers) {
        let api;
        if (node.source.value === '@deepseek-ai/dsh-tools') {
          api =
            item.type === 'ImportNamespaceSpecifier'
              ? 'api:tools'
              : `api:tools.${propertyName(item.imported) ?? 'default'}`;
        }
        declare(scope, item.local, undefined, {
          api,
          importedFrom: node.source.value,
        });
      }
    }
    if (node.type === 'FunctionDeclaration' && node.id)
      declare(scope, node.id, node);
    if (node.type === 'ClassDeclaration' && node.id)
      declare(scope, node.id, node);
    if (node.type === 'VariableDeclarator')
      declare(scope, node.id, node.init ?? undefined);
    const isFunction =
      /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(
        node.type,
      );
    if (isFunction) {
      const local: Scope = { parent: scope, bindings: new Map() };
      nodeScope.set(node, local);
      if (node.id) declare(local, node.id, node);
      for (const param of node.params) {
        declare(local, param, undefined, { parameter: true });
      }
      for (const child of children(node)) build(child, local, node);
      return;
    }
    if (node.type === 'BlockStatement' || node.type === 'CatchClause') {
      const local: Scope = { parent: scope, bindings: new Map() };
      nodeScope.set(node, local);
      if (node.type === 'CatchClause')
        declare(local, node.param, undefined, { parameter: true });
      for (const child of children(node)) build(child, local, node);
      return;
    }
    for (const child of children(node)) build(child, scope, node);
  }
  build(ast, root, null);
  function binding(name: string, node: AstNode): Binding | undefined {
    let scope: Scope | null = nodeScope.get(node) ?? root;
    while (scope) {
      if (scope.bindings.has(name)) return scope.bindings.get(name);
      scope = scope.parent;
    }
  }
  function apiPath(
    node: AstNode | undefined,
    seen = new Set<AstNode>(),
  ): string {
    if (!node || seen.has(node)) return '';
    seen = new Set(seen).add(node);
    if (node.type === 'ChainExpression' || node.type === 'AwaitExpression')
      return apiPath(asNode(node.expression) ?? node.argument, seen);
    if (node.type === 'ThisExpression') return 'this';
    if (node.type === 'Identifier') {
      const b = binding(node.name, node);
      if (b?.api) return b.api;
      if (
        b?.parameter &&
        /^(?:ctx|context|[A-Za-z_$][\w$]*Ctx)$/.test(node.name)
      )
        return 'ctx';
      if (b?.parameter && /^(?:agent|[A-Za-z_$][\w$]*Agent)$/.test(node.name))
        return 'agent';
      if (b?.value) {
        const base = apiPath(b.value, seen);
        const full =
          base + (b.destructured?.map((key) => `.${key}`).join('') ?? '');
        // Helper APIs often borrow {ctx, ...} from a dependency object.
        if (base && full.endsWith('.ctx')) return 'ctx';
        return full;
      }
      return `unknown:${node.name}`;
    }
    if (node.type === 'MemberExpression') {
      const key = node.computed
        ? literal(node.property)
        : propertyName(node.property);
      const base = apiPath(node.object, seen);
      if (key === undefined) return `${base}.[dynamic]`;
      if (base === 'this' && key === 'ctx') return 'ctx';
      return `${base}.${key}`;
    }
    if (node.type === 'CallExpression') {
      if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
        const source = literal(node.arguments[0]);
        if (source === '@deepseek-ai/dsh-tools') return 'api:tools';
      }
      const callee = apiPath(node.callee, seen);
      if (callee === 'ctx.get') {
        const key = literal(node.arguments[0]);
        if (typeof key === 'string') return `ctx.${key}`;
      }
    }
    return '';
  }
  function deref(
    node: AstNode | undefined,
    seen = new Set<AstNode>(),
  ): AstNode | undefined {
    if (!node || seen.has(node)) return node;
    seen = new Set(seen).add(node);
    if (node.type === 'Identifier') {
      const b = binding(node.name, node);
      if (b?.value && !b.destructured) return deref(b.value, seen);
    }
    return node;
  }
  function objectField(
    node: AstNode | undefined,
    key: StaticScalar | undefined,
  ): AstNode | undefined {
    const value = deref(node);
    if (value?.type !== 'ObjectExpression') return undefined;
    // Last explicit declaration wins; spread contents stay unproven.
    const prop = value.properties.findLast(
      (p) =>
        p.type === 'Property' &&
        (p.computed ? literal(p.key) : propertyName(p.key)) === key,
    );
    return asNode(prop?.value);
  }
  function literal(
    node: AstNode | undefined,
    seen = new Set<AstNode>(),
  ): StaticScalar | undefined {
    if (!node || seen.has(node)) return undefined;
    seen = new Set(seen).add(node);
    if (node.type === 'Literal')
      return isScalar(node.value) ? node.value : undefined;
    if (node.type === 'Identifier') {
      const b = binding(node.name, node);
      if (!b?.value) return undefined;
      let value: AstNode | undefined = b.value;
      for (const key of b.destructured ?? []) value = objectField(value, key);
      return literal(value, seen);
    }
    if (node.type === 'TemplateLiteral') {
      const values = node.expressions.map((x) => literal(x, seen));
      if (values.some((x) => x === undefined)) return undefined;
      return node.quasis
        .map(
          (q, i) =>
            ((q.value as { cooked?: string }).cooked ?? '') +
            (i < values.length ? String(values[i]) : ''),
        )
        .join('');
    }
    if (node.type === 'BinaryExpression' && node.operator === '+') {
      const left = literal(node.left, seen),
        right = literal(node.right, seen);
      if (typeof left === 'string' || typeof right === 'string') {
        if (left !== undefined && right !== undefined)
          return String(left) + String(right);
      }
      if (typeof left === 'number' && typeof right === 'number')
        return left + right;
    }
    if (node.type === 'MemberExpression')
      return literal(
        objectField(
          node.object,
          node.computed
            ? literal(node.property, seen)
            : propertyName(node.property),
        ),
        seen,
      );
    return undefined;
  }
  function staticStrings(node: AstNode | undefined): string[] | undefined {
    const single = literal(node);
    if (typeof single === 'string') return [single];
    const resolved = deref(node);
    if (
      resolved?.type !== 'ArrayExpression' ||
      !Array.isArray(resolved.elements)
    )
      return undefined;
    const values = resolved.elements.map((item) => literal(asNode(item)));
    return values.every((value): value is string => typeof value === 'string')
      ? values
      : undefined;
  }
  function functionReturns(fn: AstNode | undefined): AstNode[] {
    if (!fn) return [];
    if (fn.type === 'ArrowFunctionExpression' && fn.expression)
      return [fn.body];
    const returns: AstNode[] = [];
    function visit(node: AstNode): void {
      if (
        node !== fn &&
        /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(
          node.type,
        )
      )
        return;
      if (node.type === 'ReturnStatement' && node.argument)
        returns.push(node.argument);
      else for (const child of children(node)) visit(child);
    }
    visit(fn);
    return returns;
  }
  function toolObjects(
    node: AstNode | undefined,
    seen = new Set<AstNode>(),
  ): AstNode[] {
    if (!node || seen.has(node)) return [];
    seen = new Set(seen).add(node);
    if (node.type === 'Identifier') {
      const b = binding(node.name, node);
      return b?.value ? toolObjects(b.value, seen) : [];
    }
    if (node.type === 'ObjectExpression')
      return objectField(node, 'name') ? [node] : [];
    if (node.type === 'ConditionalExpression')
      return [
        ...toolObjects(node.consequent, seen),
        ...toolObjects(node.alternate, seen),
      ];
    if (node.type === 'LogicalExpression')
      return [
        ...toolObjects(node.left, seen),
        ...toolObjects(node.right, seen),
      ];
    if (node.type === 'AwaitExpression' || node.type === 'ChainExpression')
      return toolObjects(node.argument ?? asNode(node.expression), seen);
    if (node.type === 'CallExpression') {
      if (apiPath(node.callee) === 'api:tools.defineTool')
        return toolObjects(node.arguments[0], seen);
      const fn = deref(node.callee);
      if (
        /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(
          fn?.type ?? '',
        )
      ) {
        return functionReturns(fn).flatMap((value) => toolObjects(value, seen));
      }
    }
    if (
      /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(
        node.type,
      )
    )
      return functionReturns(node).flatMap((value) => toolObjects(value, seen));
    return [];
  }
  function conditional(node: AstNode): boolean {
    let cursor = parents.get(node);
    while (cursor) {
      if (
        [
          'IfStatement',
          'ConditionalExpression',
          'LogicalExpression',
          'SwitchCase',
        ].includes(cursor.type)
      )
        return true;
      cursor = parents.get(cursor);
    }
    return false;
  }
  return {
    apiPath,
    objectField,
    literal,
    staticStrings,
    deref,
    toolObjects,
    conditional,
  };
}

async function resolveLocal(
  root: string,
  importer: string,
  specifier: unknown,
): Promise<string | undefined> {
  if (
    typeof specifier !== 'string' ||
    (!specifier.startsWith('.') && !path.isAbsolute(specifier))
  )
    return;
  const candidate = path.resolve(path.dirname(importer), specifier);
  if (
    !inside(root, candidate) ||
    candidate.split(path.sep).includes('node_modules')
  )
    return;
  for (const name of [
    candidate,
    ...['.js', '.mjs', '.cjs'].map((ext) => candidate + ext),
    path.join(candidate, 'index.js'),
  ]) {
    if (!JS.test(name)) continue;
    try {
      if (
        (await fs.stat(name)).isFile() &&
        inside(root, await fs.realpath(name))
      )
        return name;
    } catch {}
  }
}

/**
 * Potential capability inventory of shipped JS artifacts, including disabled branches.
 * Counts are known names, never a promise of complete semantic behavior.
 */
export async function scanPackage(
  packageDir: string,
  options: ScanOptions = {},
): Promise<ScanReport> {
  const root = await fs.realpath(packageDir);
  const result: ScanReport = {
    toolDefinitions: [],
    promptOperations: [],
    uiSlots: [],
    otherEffects: [],
    unresolved: [],
    skillDefinitions: [],
    skillProviders: [],
    packagedSkills: [],
    skillRoots: [],
    scannedFiles: [],
    errors: [],
    coverage: {
      mode: 'static',
      includesDisabledCode: true,
      executesPlugin: false,
      completeness: 'partial',
      knownToolCount: 0,
      unknownToolRegistrations: 0,
      scannedBytes: 0,
      limitations: [
        'Dynamic names, remote/MCP-discovered capabilities and arbitrary code cannot be enumerated completely.',
        'API matches describe potential operations, not proof that a path executes or that a UI is currently rendered.',
        'Third-party dependencies and source maps are not traversed; identical tool names are deduplicated within this package.',
      ],
    },
  };
  let manifest: PackageManifest;
  try {
    const raw: unknown = JSON.parse(
      await fs.readFile(path.join(root, 'package.json'), 'utf8'),
    );
    const parsed = asRecord(raw);
    if (!parsed) throw new Error('Package manifest must be a JSON object.');
    const dsh = asRecord(parsed.dsh),
      bundle = asRecord(dsh?.bundle);
    manifest = {
      name: staticText(parsed.name),
      main: staticText(parsed.main),
      exports: parsed.exports,
      ...(dsh
        ? {
            dsh: {
              client: dsh.client,
              ...(bundle ? { bundle: { patch: bundle.patch } } : {}),
            },
          }
        : {}),
    };
  } catch (error) {
    result.errors.push({ file: 'package.json', message: errorMessage(error) });
    return result;
  }
  const exported = manifest.exports;
  const exportsMap = asRecord(exported);
  let host = options.hostEntry;
  const subpath =
    options.specifier &&
    manifest.name &&
    options.specifier !== manifest.name &&
    options.specifier.startsWith(`${manifest.name}/`)
      ? `./${options.specifier.slice(manifest.name.length + 1)}`
      : undefined;
  let unresolvedSubpath = false;
  if (!host && subpath) {
    host = rootExport(exportsMap?.[subpath]);
    if (!host && exported && typeof exported === 'object') {
      for (const [key, value] of Object.entries(exported)) {
        if (!key.includes('*')) continue;
        const [prefix, suffix] = key.split('*');
        if (!subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue;
        const target = rootExport(value);
        if (target) {
          host = target.replaceAll(
            '*',
            subpath.slice(prefix.length, suffix ? -suffix.length : undefined),
          );
          break;
        }
      }
    }
    if (!host && !exported)
      host = await resolveLocal(root, path.join(root, 'package.json'), subpath);
    if (!host) {
      unresolvedSubpath = true;
      result.errors.push({
        file: subpath,
        message:
          'Configured module subpath could not be resolved statically; package root was not substituted.',
      });
    }
  }
  const conditionalRoot =
    exported &&
    typeof exported === 'object' &&
    !Array.isArray(exported) &&
    !Object.keys(exported).some((key) => key.startsWith('.'))
      ? exported
      : undefined;
  if (!unresolvedSubpath)
    host ??=
      rootExport(
        exportsMap?.['.'] ??
          conditionalRoot ??
          (typeof exported === 'string' ? exported : undefined),
      ) ??
      manifest.main ??
      'index.js';
  const client =
    options.clientEntry ??
    (manifest.dsh?.client ? rootExport(exportsMap?.['./client']) : undefined);
  const queue: { file: string; side: 'host' | 'client' }[] = [];
  for (const [entry, side] of [
    [host, 'host'],
    [client, 'client'],
  ] as const) {
    if (!entry) continue;
    const file = path.resolve(root, entry);
    if (inside(root, file)) queue.push({ file, side });
    else
      result.errors.push({
        file: entry,
        message: 'Entry path escapes package directory.',
      });
  }
  const seen = new Set<string>(),
    knownTools = new Map<string, ToolDefinitionEvidence>();
  let bytes = 0;
  while (queue.length) {
    const { file, side } = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    const relative = path.relative(root, file);
    if (result.scannedFiles.length >= MAX_FILES || bytes >= MAX_PACKAGE_BYTES) {
      result.unresolved.push({
        kind: 'limit',
        message: 'Package scan limit reached.',
        location: { file: relative, line: 1 },
      });
      break;
    }
    let code: string, ast: AstNode;
    try {
      const real = await fs.realpath(file);
      if (!inside(root, real))
        throw new Error('Source symlink escapes package directory.');
      const stat = await fs.stat(file);
      if (stat.size > MAX_FILE_BYTES)
        throw new Error('Source exceeds per-file scan limit.');
      code = await fs.readFile(file, 'utf8');
      bytes += Buffer.byteLength(code);
      ast = parse(code, {
        ecmaVersion: 'latest',
        sourceType: 'module',
        locations: true,
        allowHashBang: true,
      }) as unknown as AstNode;
    } catch (error) {
      result.errors.push({ file: relative, message: errorMessage(error) });
      continue;
    }
    result.scannedFiles.push({
      file: relative,
      side,
      bytes: Buffer.byteLength(code),
    });
    let analysis;
    try {
      analysis = createAnalysis(ast);
    } catch (error) {
      result.errors.push({
        file: relative,
        message: `Static binding analysis failed: ${errorMessage(error)}`,
      });
      continue;
    }
    const dependencies = new Set<string>(),
      candidates: AstNode[] = [],
      connected = new Set<AstNode>();
    const location = (node: AstNode): AuditLocation => ({
      file: relative,
      line: node.loc.start.line,
      column: node.loc.start.column + 1,
      side,
    });
    const addUnresolved = (kind: string, node: AstNode, message: string) =>
      result.unresolved.push({ kind, location: location(node), message });
    walk(ast, (node) => {
      if (
        node.type === 'ImportDeclaration' ||
        node.type === 'ExportNamedDeclaration' ||
        node.type === 'ExportAllDeclaration'
      ) {
        if (typeof node.source?.value === 'string')
          dependencies.add(node.source.value);
      }
      if (node.type === 'ImportExpression') {
        const specifier = analysis.literal(node.source);
        if (typeof specifier === 'string') dependencies.add(specifier);
        else
          addUnresolved(
            'dynamic-import',
            node,
            'Dynamic import target cannot be resolved statically.',
          );
      }
      if (node.type !== 'CallExpression') return;
      const api = analysis.apiPath(node.callee);
      const first = node.arguments[0];
      if (
        (node.callee.type === 'Identifier' && node.callee.name === 'require') ||
        api === 'unknown:require.async'
      ) {
        const specifier = analysis.literal(first);
        if (typeof specifier === 'string') dependencies.add(specifier);
      }
      if (api === 'api:tools.defineTool') candidates.push(node);
      if (api === 'ctx.tools.register') {
        const objects = analysis.toolObjects(first);
        if (!objects.length)
          addUnresolved(
            'tool-registration',
            node,
            'Tool registration exists; its definition is dynamic or outside the local analysis.',
          );
        for (const object of objects) {
          connected.add(object);
          const name = analysis.literal(analysis.objectField(object, 'name'));
          if (typeof name !== 'string') {
            addUnresolved(
              'dynamic-tool-name',
              object,
              'Tool definition exists but its name is not statically constant.',
            );
            continue;
          }
          const evidence = {
            location: location(object),
            registration: location(node),
            conditional: analysis.conditional(node),
          };
          const previous = knownTools.get(name);
          if (previous) {
            const key = JSON.stringify(evidence);
            if (!previous.evidence.some((item) => JSON.stringify(item) === key))
              previous.evidence.push(evidence);
          } else {
            const description = analysis.literal(
              analysis.objectField(object, 'description'),
            );
            const tool: ToolDefinitionEvidence = {
              name,
              ...(typeof description === 'string' ? { description } : {}),
              location: location(object),
              confidence: 'static',
              conditional: analysis.conditional(node),
              evidence: [evidence],
            };
            knownTools.set(name, tool);
            result.toolDefinitions.push(tool);
          }
        }
      }
      if (
        /^ctx\.systemPrompt\.(section|context|tools|variable|suppressRuntimeContext)$/.test(
          api,
        )
      ) {
        result.promptOperations.push({
          api,
          name:
            staticText(analysis.literal(analysis.objectField(first, 'name'))) ??
            staticText(analysis.literal(first)) ??
            null,
          location: location(node),
          confidence: 'static',
          kind: 'registration',
        });
      }
      if (api === 'ctx.on' || api === 'ctx.once') {
        const event = analysis.literal(first);
        if (typeof event === 'string' && PROMPT_HOOKS.has(event))
          result.promptOperations.push({
            api,
            event,
            location: location(node),
            confidence: 'possible',
            kind: 'hook',
            note: 'Registers a request/step/prompt hook; the hook may only observe or forward.',
          });
        else if (typeof event === 'string')
          result.otherEffects.push({
            kind: 'event-hook',
            api,
            event,
            location: location(node),
          });
      }
      if (
        /^(?:agent|ctx\.agent)\.(?:inject|inbox\.(?:push|append|remove))$/.test(
          api,
        )
      ) {
        result.promptOperations.push({
          api,
          location: location(node),
          confidence: 'static',
          kind: 'context-operation',
        });
      }
      if (api === 'ctx.slots.register') {
        const slot = analysis.literal(analysis.objectField(first, 'name'));
        const registrationId = analysis.literal(
          analysis.objectField(first, 'id') ??
            analysis.objectField(first, 'key'),
        );
        if (typeof slot === 'string')
          result.uiSlots.push({
            slot,
            ...(registrationId !== undefined ? { registrationId } : {}),
            location: location(node),
            confidence: 'static',
            conditional: analysis.conditional(node),
          });
        else
          addUnresolved(
            'dynamic-ui-slot',
            node,
            'UI slot registration exists but its target is not statically constant.',
          );
      }
      if (api === 'ctx.skills.register') {
        const name = analysis.literal(analysis.objectField(first, 'name'));
        result.skillDefinitions.push({
          name: typeof name === 'string' ? name : null,
          api,
          location: location(node),
          confidence: 'static',
          kind: 'runtime-registration',
        });
        if (typeof name !== 'string')
          addUnresolved(
            'dynamic-skill-name',
            node,
            'Skill registration exists but its name is not statically constant.',
          );
      }
      if (api === 'ctx.skills.registerProvider') {
        result.skillProviders.push({
          api,
          location: location(node),
          confidence: 'static',
          kind: 'provider-registration',
          note: 'Provider catalogs may depend on workspace, configuration, network or credentials; their total is not statically enumerable.',
        });
        addUnresolved(
          'dynamic-skill-provider',
          node,
          'Skill provider registration exists; its full catalog is only available through provider discovery.',
        );
      }
      if (/^ctx\.tools\.(restrict|guard|setExecutor)$/.test(api)) {
        const allow = analysis.staticStrings(
          analysis.objectField(first, 'allow'),
        );
        const deny = analysis.staticStrings(
          analysis.objectField(first, 'deny'),
        );
        const targets = [
          ...(allow?.map((name) => `allow:${name}`) ?? []),
          ...(deny?.map((name) => `deny:${name}`) ?? []),
        ];
        const details = [
          allow ? `allow=[${allow.join(', ')}]` : '',
          deny ? `deny=[${deny.join(', ')}]` : '',
        ].filter(Boolean);
        result.otherEffects.push({
          kind: 'tool-policy',
          api,
          location: location(node),
          action: api.split('.').at(-1),
          ...(targets.length ? { targets } : {}),
          ...(details.length ? { detail: details.join(' · ') } : {}),
        });
      }
      if (
        /^ctx\.webServer\.(route|register|upgrade|registerUpgrade|fallback|setFallback)$/.test(
          api,
        )
      ) {
        const routePath = staticText(
          analysis.literal(analysis.objectField(first, 'path')),
        );
        const routeKind = staticText(
          analysis.literal(analysis.objectField(first, 'kind')),
        );
        const methods = analysis.staticStrings(
          analysis.objectField(first, 'method') ??
            analysis.objectField(first, 'methods'),
        );
        const method = methods?.join(', ');
        const details = [routeKind, method, routePath].filter(
          (part): part is string => typeof part === 'string',
        );
        result.otherEffects.push({
          kind: 'host-route',
          api,
          location: location(node),
          ...(routePath !== undefined ? { path: routePath } : {}),
          ...(routeKind !== undefined ? { routeKind } : {}),
          ...(method !== undefined ? { method } : {}),
          ...(details.length ? { detail: details.join(' ') } : {}),
        });
      }
      if (/^ctx\.credentials\./.test(api)) {
        // Only the addressing key is retained. Credential payload arguments are never serialized.
        const keyName = staticText(analysis.literal(first));
        const action = api.split('.').at(-1);
        result.otherEffects.push({
          kind: 'credentials',
          api,
          location: location(node),
          action,
          ...(keyName !== undefined
            ? { keyName, detail: `${action}: ${keyName}` }
            : {}),
        });
      }
      if (api === 'ctx.provide') {
        const service = staticText(analysis.literal(first));
        result.otherEffects.push({
          kind: 'service',
          api,
          name: service ?? null,
          ...(service !== undefined ? { service, detail: service } : {}),
          location: location(node),
        });
      }
      if (/^ctx\.llm\.(register|registerProvider|adapter)$/.test(api))
        result.otherEffects.push({
          kind: 'model-provider',
          api,
          location: location(node),
        });
      if (
        /^unknown:(?:document|window)\./.test(api) &&
        /\.(appendChild|append|insertAdjacentHTML|addEventListener|replaceChildren|querySelector)$/.test(
          api,
        )
      )
        result.otherEffects.push({
          kind: 'browser-api',
          api,
          location: location(node),
          confidence: 'possible',
        });
    });
    for (const candidate of candidates) {
      const object = analysis.deref(candidate.arguments[0]);
      if (!object || !connected.has(object)) {
        const name = analysis.literal(analysis.objectField(object, 'name'));
        addUnresolved(
          'unconnected-tool-definition',
          candidate,
          `Tool definition${typeof name === 'string' ? ` ${name}` : ''} was found, but no local registration link was proven.`,
        );
      }
    }
    for (const specifier of dependencies) {
      const next = await resolveLocal(root, file, specifier);
      if (next) queue.push({ file: next, side });
      else if (specifier.startsWith('.'))
        addUnresolved(
          'local-import',
          ast,
          `Local artifact not scanned: ${specifier}`,
        );
    }
  }
  result.toolDefinitions.sort((a, b) => a.name.localeCompare(b.name));
  result.coverage.knownToolCount = result.toolDefinitions.length;
  result.coverage.unknownToolRegistrations = result.unresolved.filter((x) =>
    ['tool-registration', 'dynamic-tool-name'].includes(x.kind),
  ).length;
  result.coverage.scannedBytes = bytes;
  result.coverage.note =
    'Potential operations found in shipped artifacts. Disabled branches are included; not detected does not mean absent.';
  await discoverSkillRoots(root, manifest, result);
  await discoverPackagedSkills(root, result);
  return result;
}

async function discoverSkillRoots(
  root: string,
  manifest: PackageManifest,
  result: ScanReport,
): Promise<void> {
  const configured = manifest.dsh?.bundle?.patch;
  const patches =
    typeof configured === 'string'
      ? [configured]
      : Array.isArray(configured)
        ? configured
        : [];
  for (const patch of patches) {
    if (typeof patch !== 'string') continue;
    const absolute = path.resolve(root, patch);
    if (!inside(root, absolute)) continue;
    let text, document;
    try {
      if (!inside(root, await fs.realpath(absolute))) continue;
      if ((await fs.stat(absolute)).size > 1024 * 1024) continue;
      text = await fs.readFile(absolute, 'utf8');
      const lineCounter = new LineCounter();
      document = parseDocument(text, {
        lineCounter,
        customTags: [
          {
            tag: 'tag:yaml.org,2002:js',
            resolve: (value: string) => ({ expression: value }),
          },
        ],
      });
      if (document.errors.length) throw document.errors[0];
      const value: unknown = document.toJS({ maxAliasCount: 100 });
      const pending: unknown[] = [value],
        seen = new Set<object>();
      while (pending.length) {
        const raw = pending.pop();
        if (Array.isArray(raw)) {
          if (seen.has(raw)) continue;
          seen.add(raw);
          pending.push(...raw);
          continue;
        }
        const node = asRecord(raw);
        if (!node || typeof node !== 'object' || seen.has(node)) continue;
        seen.add(node);
        if (
          typeof node.name === 'string' &&
          /(?:^|\/)dsh-skill-filesystem$/.test(node.name)
        ) {
          const config = asRecord(node.config) ?? {};
          const at = text.indexOf(node.name);
          const location: AuditLocation = {
            file: path.relative(root, absolute),
            line: at >= 0 ? lineCounter.linePos(at).line : 1,
            side: 'configuration',
          };
          for (const field of ['customSkillDirs', 'bundledSkillDir']) {
            const values = Array.isArray(config[field])
              ? config[field]
              : config[field] === undefined
                ? []
                : [config[field]];
            for (const declared of values) {
              result.skillRoots.push({
                field,
                ...(typeof declared === 'string'
                  ? { path: declared }
                  : {
                      expression:
                        staticText(asRecord(declared)?.expression) ??
                        '<dynamic>',
                    }),
                moduleName: node.name,
                location,
                confidence: 'declaration',
                enabled:
                  node.disabled === true ? false : 'conditional-or-enabled',
                note: 'Declared filesystem skill root; JS expressions are preserved as text and never evaluated.',
              });
            }
          }
        }
        pending.push(...Object.values(node));
      }
    } catch (error) {
      result.unresolved.push({
        kind: 'skill-root-config',
        message: `Could not statically inspect bundle skill roots: ${errorMessage(error)}`,
        location: { file: path.relative(root, absolute), line: 1 },
      });
    }
  }
}

async function discoverPackagedSkills(
  root: string,
  result: ScanReport,
): Promise<void> {
  const pending = [root],
    seen = new Set<string>();
  let visited = 0;
  while (
    pending.length &&
    visited < 1600 &&
    result.packagedSkills.length < 300
  ) {
    const dir = pending.shift()!;
    let real, entries;
    try {
      real = await fs.realpath(dir);
      if (!inside(root, real) || seen.has(real)) continue;
      seen.add(real);
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    visited++;
    for (const entry of entries) {
      if (
        entry.name === 'node_modules' ||
        entry.name === '.git' ||
        entry.name === '.cache'
      )
        continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(absolute);
      else if (entry.isFile() && entry.name === 'SKILL.md') {
        let name = path.basename(dir),
          description;
        try {
          const stat = await fs.stat(absolute);
          if (stat.size > 1024 * 1024) continue;
          const text = await fs.readFile(absolute, 'utf8');
          const frontmatter = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
          if (frontmatter) {
            // Read only display scalars; this does not interpret skill instructions.
            const field = (key: string) =>
              new RegExp(`^${key}:\\s*(.+)$`, 'm')
                .exec(frontmatter)?.[1]
                ?.trim()
                .replace(/^(['"])(.*)\1$/, '$2');
            name = field('name') ?? name;
            description = field('description');
          }
        } catch {
          continue;
        }
        result.packagedSkills.push({
          name,
          ...(description ? { description } : {}),
          path: path.relative(root, absolute),
          location: {
            file: path.relative(root, absolute),
            line: 1,
            side: 'resource',
          },
          kind: 'packaged-file',
          confidence: 'static',
          mounted: 'unknown',
          note: 'Shipped SKILL.md resource; this alone does not prove the file is mounted as an available skill.',
        });
      }
    }
  }
  result.packagedSkills.sort((a, b) =>
    (a.path ?? '').localeCompare(b.path ?? ''),
  );
  if (pending.length)
    result.unresolved.push({
      kind: 'skill-file-limit',
      message: 'Packaged skill discovery reached its directory or file limit.',
      location: { file: '.', line: 1 },
    });
}
