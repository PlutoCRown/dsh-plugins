import { POLICY_MODULE, POLICY_ROW_ID } from './constants.js';

export interface PluginRow {
  id?: string;
  name?: string;
  group?: boolean;
  config?: unknown;
  disabled?: unknown;
  [key: string]: unknown;
}

const MARK = '/* plutocrown-skill-manager: ';
const INSTALLED =
  "(() => { try { process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@plutocrown/dsh-skill-manager/package.json'); return true } catch (error) { return error?.code !== 'MODULE_NOT_FOUND' } })()";
/** True once this package can no longer be resolved, so an uninstall does not reject the whole mode. */
export const WHEN_GONE = `${MARK}off once the package is uninstalled */ !${INSTALLED}`;

export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export const same = (left: unknown, right: unknown): boolean =>
  stable(left) === stable(right);

function isGroup(
  row: PluginRow | undefined,
): row is PluginRow & { config: PluginRow[] } {
  return row?.group === true && Array.isArray(row.config);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as { __jsExpr?: unknown }).__jsExpr !== 'string'
  );
}

function rowsById(
  rows: readonly PluginRow[],
  found = new Map<string, PluginRow>(),
): Map<string, PluginRow> {
  for (const row of rows) {
    if (typeof row?.id === 'string') found.set(row.id, row);
    if (isGroup(row)) rowsById(row.config, found);
  }
  return found;
}

function pick(
  base: unknown,
  user: unknown,
  latest: unknown,
  conflicts: string[],
  label: string,
): unknown {
  if (same(user, base)) return latest;
  if (same(latest, base) || same(latest, user)) return user;
  conflicts.push(label);
  return user;
}

function mergeFields(
  base: PluginRow,
  user: PluginRow,
  latest: PluginRow,
  conflicts: string[],
  id: string,
): PluginRow {
  const out: PluginRow = {};
  for (const key of new Set([
    ...Object.keys(latest),
    ...Object.keys(user),
    ...Object.keys(base),
  ])) {
    let value: unknown;
    if (
      key === 'config' &&
      isRecord(base.config) &&
      isRecord(user.config) &&
      isRecord(latest.config)
    ) {
      const config: Record<string, unknown> = {};
      for (const name of new Set([
        ...Object.keys(latest.config),
        ...Object.keys(user.config),
        ...Object.keys(base.config),
      ])) {
        const merged = pick(
          base.config[name],
          user.config[name],
          latest.config[name],
          conflicts,
          `${id}.config.${name}`,
        );
        if (merged !== undefined) config[name] = merged;
      }
      value = config;
    } else {
      value = pick(
        base[key],
        user[key],
        latest[key],
        conflicts,
        `${id}.${key}`,
      );
    }
    if (value !== undefined) out[key] = structuredClone(value);
  }
  return out;
}

/** Merge a mode's saved rows onto newer built-in rows. Our policy row is kept when the built-in list does not have it. */
export function rebase(
  userRows: readonly PluginRow[],
  latestRows: readonly PluginRow[],
  baseRows: readonly PluginRow[] | undefined,
): PluginRow[] {
  const user = rowsById(userRows);
  const base = baseRows === undefined ? undefined : rowsById(baseRows);
  const latestIds = rowsById(latestRows);
  const conflicts: string[] = [];
  const visit = (list: readonly PluginRow[]): PluginRow[] =>
    list.map((latest) => {
      const id = typeof latest?.id === 'string' ? latest.id : undefined;
      if (id === undefined) return structuredClone(latest);
      const mine = user.get(id);
      const original =
        base === undefined
          ? mine === undefined
            ? undefined
            : latest
          : base.get(id);
      if (mine === undefined) return structuredClone(latest);
      if (isGroup(latest)) {
        const { config: _latestRows, ...latestOwn } = latest;
        const { config: _userRows, ...userOwn } = mine;
        const { config: _baseRows, ...baseOwn } = original ?? latest;
        return {
          ...mergeFields(baseOwn, userOwn, latestOwn, conflicts, id),
          config: visit(latest.config),
        };
      }
      return mergeFields(original ?? latest, mine, latest, conflicts, id);
    });
  const rows = visit(latestRows);
  let previous: string | undefined;
  for (const row of userRows) {
    const id = typeof row?.id === 'string' ? row.id : undefined;
    if (id !== undefined && !latestIds.has(id)) {
      const addedByUser = base !== undefined && !base.has(id);
      if (
        row.name === POLICY_MODULE ||
        row.id === POLICY_ROW_ID ||
        addedByUser
      ) {
        const at =
          previous === undefined
            ? -1
            : rows.findIndex((candidate) => candidate?.id === previous);
        rows.splice(at + 1, 0, structuredClone(row));
      }
    }
    if (id !== undefined) previous = id;
  }
  return rows;
}

export function hasPolicyRow(rows: readonly PluginRow[]): boolean {
  return rows.some(
    (row) =>
      row?.id === POLICY_ROW_ID || (isGroup(row) && hasPolicyRow(row.config)),
  );
}

export function withoutPolicyRow(rows: readonly PluginRow[]): PluginRow[] {
  return rows
    .filter((row) => row?.id !== POLICY_ROW_ID)
    .map((row) =>
      isGroup(row) ? { ...row, config: withoutPolicyRow(row.config) } : row,
    );
}

export function policyRow(preset: string): PluginRow {
  return {
    id: POLICY_ROW_ID,
    name: POLICY_MODULE,
    config: { preset },
    disabled: { __jsExpr: WHEN_GONE },
  };
}

export function withPolicyRow(
  rows: readonly PluginRow[],
  preset: string,
  wanted: boolean,
): PluginRow[] {
  const rest = withoutPolicyRow(rows);
  return wanted ? [...rest, policyRow(preset)] : rest;
}

export function planRows(input: {
  current: readonly PluginRow[];
  builtIn: readonly PluginRow[];
  base?: readonly PluginRow[];
  preset: string;
  wanted: boolean;
}): PluginRow[] {
  const merged =
    input.base === undefined || same(input.base, input.builtIn)
      ? input.current
      : rebase(input.current, input.builtIn, input.base);
  return withPolicyRow(merged, input.preset, input.wanted);
}

/** Update an override that is only the recorded built-in rows plus our policy row. */
export function refreshRows(input: {
  current: readonly PluginRow[];
  builtIn: readonly PluginRow[];
  base?: readonly PluginRow[];
  preset: string;
}): PluginRow[] | undefined {
  if (!hasPolicyRow(input.current)) return undefined;
  const wanted = withPolicyRow(input.builtIn, input.preset, true);
  if (same(input.current, wanted)) return undefined;
  if (input.base === undefined)
    return same(withoutPolicyRow(input.current), input.builtIn)
      ? wanted
      : undefined;
  return same(withoutPolicyRow(input.current), input.base) ? wanted : undefined;
}
