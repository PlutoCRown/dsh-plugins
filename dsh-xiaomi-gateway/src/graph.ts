import { z } from 'zod';
import {
  checkReachability,
  getDeviceSpec,
  isEditorCompatibleNodeId,
  isGhostDevice,
  lintGraph,
  listAvailVarsForRule,
  listDevices,
  nodeSchemaForType,
  validateGraph,
  type ResourceDeps,
  type LintIssue,
} from '@eyaeya/xgg-core';

export class AutomationError extends Error {}
const position = z
  .object({
    x: z.number(),
    y: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
    exprHeight: z.number().optional(),
  })
  .strict();
const pin = z.string().regex(/^[A-Za-z0-9]+$/);
const draftNode = z.strictObject({
  id: z.string().max(100).refine(isEditorCompatibleNodeId),
  type: z
    .string()
    .regex(/^[A-Za-z][a-zA-Z0-9]*$/)
    .refine(
      (t) => !Object.hasOwn(Object.prototype, t) && !!nodeSchemaForType(t),
      '不支持的节点类型',
    ),
  cfg: z.looseObject({
    name: z.string().trim().min(1).max(200),
    urn: z.string().optional(),
    version: z.number().default(1),
    pos: position.optional(),
  }),
  inputs: z.record(pin, z.null()).default({}),
  outputs: z
    .record(pin, z.array(z.string().regex(/^[a-zA-Z0-9]+\.[a-zA-Z0-9]+$/)))
    .default({ output: [] }),
  props: z
    .looseObject({
      did: z.string().min(1).optional(),
      siid: z.int().positive().optional(),
      eiid: z.int().positive().optional(),
      arguments: z
        .array(z.looseObject({ piid: z.int().positive() }))
        .optional(),
    })
    .default({}),
});
export const draftNodes = z.array(draftNode).min(1).max(256);
type Nodes = z.output<typeof draftNodes>;

// Keep every edge in the layout calculation except back-edges in cycles.
// The SDK only exposes its layout helper as a live write, not a draft operation.
function layout(nodes: Nodes) {
  const incoming = new Map(nodes.map((n) => [n.id, new Set<string>()]));
  for (const node of nodes)
    for (const endpoint of Object.values(node.outputs).flat()) {
      incoming.get(endpoint.split('.')[0])?.add(node.id);
    }
  const depths = new Map<string, number>();
  const visiting = new Set<string>();
  function depth(id: string): number {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;
    visiting.add(id);
    let column = 0;
    for (const parent of incoming.get(id) ?? [])
      if (!visiting.has(parent)) column = Math.max(column, 1 + depth(parent));
    visiting.delete(id);
    depths.set(id, column);
    return column;
  }
  const widths = new Map<number, number>(),
    bottom = new Map<number, number>();
  for (const n of nodes) {
    const column = depth(n.id);
    widths.set(
      column,
      Math.max(widths.get(column) ?? 0, n.cfg.pos?.width ?? 320),
    );
  }
  for (const n of nodes) {
    const column = depth(n.id);
    let x = 80;
    for (let i = 0; i < column; i++) x += (widths.get(i) ?? 320) + 64;
    const y = bottom.get(column) ?? 80;
    const pos = { width: 320, height: 280, ...n.cfg.pos, x, y };
    n.cfg.pos = pos;
    bottom.set(column, y + pos.height + 52);
  }
}

type DeviceDetails = {
  did: string;
  name: string;
  room: string;
  online: boolean;
};
interface PreparedGraph {
  nodes: Nodes;
  devices: DeviceDetails[];
  warnings: LintIssue[];
  getDeviceSpec: typeof getDeviceSpec;
  listAvailVars: (id: string) => ReturnType<typeof listAvailVarsForRule>;
}
export async function prepareGraph(
  id: string,
  nodes: Nodes,
  deps: ResourceDeps,
  spec: typeof getDeviceSpec,
  autoLayout: boolean,
): Promise<PreparedGraph> {
  if (autoLayout || nodes.some((n) => !n.cfg.pos)) layout(nodes);
  const devices = nodes.some((n) => n.type.startsWith('device'))
    ? await listDevices(deps)
    : {};
  const specs = new Map<string, Awaited<ReturnType<typeof getDeviceSpec>>>();
  const deviceDetails = new Map<string, DeviceDetails>();
  for (const node of nodes) {
    if (node.type.startsWith('device')) {
      const did = node.props.did;
      if (!did || !Object.hasOwn(devices, did))
        throw new AutomationError(`节点 ${node.id} 的设备不在当前网关目录中。`);
      const device = devices[did];
      if (
        isGhostDevice(device) ||
        !device.urn ||
        (node.cfg.urn && node.cfg.urn !== device.urn)
      )
        throw new AutomationError(`节点 ${node.id} 与网关设备能力不匹配。`);
      node.cfg.urn = device.urn;
      deviceDetails.set(did, {
        did,
        name: device.name,
        room: device.roomName,
        online: device.online,
      });
      if (!specs.has(device.urn)) {
        const model = await spec(device.urn, {
          timeoutMs: deps.timeoutMs,
        }).catch(() => {
          throw new AutomationError(
            `无法读取节点 ${node.id} 的 MIoT 规格，未写入。`,
          );
        });
        if (model.type !== device.urn)
          throw new AutomationError('设备规格与网关目录不匹配。');
        specs.set(device.urn, model);
      }
      // The SDK permits a missing event on older specs. Drafts require
      // positive evidence for each selected event and argument.
      const { siid, eiid } = node.props;
      if (eiid !== undefined) {
        const service = specs
          .get(device.urn)
          ?.services.find((s) => s.iid === siid);
        const event = service?.events?.find((e) => e.iid === eiid);
        if (
          !event ||
          node.props.arguments?.some(
            (arg) =>
              !event.arguments?.includes(arg.piid) ||
              !service?.properties?.some((p) => p.iid === arg.piid),
          )
        )
          throw new AutomationError(
            `节点 ${node.id} 的事件或参数不在设备规格中。`,
          );
      }
    }
    const result = nodeSchemaForType(node.type)?.safeParse(node);
    if (!result?.success)
      throw new AutomationError(
        `节点 ${node.id} 格式无效。 ${
          result?.error.issues
            .slice(0, 3)
            .map((i) => i.path.join('.') + ' ' + i.message)
            .join(' / ') ?? ''
        }`,
      );
  }
  const graph = { id, nodes };
  const specFor = async (urn: string) => {
    const model = specs.get(urn);
    if (!model) throw new AutomationError('设备规格未加载。');
    return model;
  };
  const varsFor = (ruleId: string) => listAvailVarsForRule(ruleId, deps);
  const issues = [
    ...lintGraph({ graph, strict: true, devices }),
    ...checkReachability(nodes),
    ...(await validateGraph({
      graph,
      getDeviceSpec: specFor,
      getDevice: async (did) => devices[did],
      listAvailVars: varsFor,
      requireCanonicalDeviceOutputVariableRefs: true,
    })),
  ];
  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length)
    throw new AutomationError(
      errors
        .slice(0, 5)
        .map((i) => i.path + ' ' + i.message)
        .join('\n'),
    );
  return {
    nodes,
    devices: [...deviceDetails.values()],
    warnings: issues,
    getDeviceSpec: specFor,
    listAvailVars: varsFor,
  };
}
