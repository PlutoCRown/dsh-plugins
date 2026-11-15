import { z } from 'zod';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { OAuthCloud } from './cloud.js';
import { writePrivate } from './store.js';
import type { Json } from './backend.js';

interface Home {
  home_id: string;
  uid: string;
  name: string;
}
export interface SceneClient {
  homes(signal: AbortSignal): Promise<Home[]>;
  scenes(home: Home, signal: AbortSignal): Promise<Json[]>;
  catalog(home: Home, signal: AbortSignal): Promise<Json[]>;
  edit(home: Home, scene: Json, signal: AbortSignal): Promise<void>;
}
export class CloudScenes implements SceneClient {
  constructor(private cloud: Pick<OAuthCloud, 'call'>) {}
  async homes(signal: AbortSignal): Promise<Home[]> {
    const result = (
      await this.cloud.call(
        '/app/v2/homeroom/gethome',
        {
          limit: 150,
          fetch_share: false,
          fetch_share_dev: false,
          plat_form: 0,
          app_ver: 9,
        },
        signal,
      )
    ).result;
    if (!Array.isArray(result?.homelist))
      throw new Error('米家家庭目录无效。');
    const homes = result.homelist
      .filter((row: Json) => row.id !== undefined && row.uid !== undefined)
      .map((row: Json) => ({
        home_id: String(row.id),
        uid: String(row.uid),
        name: String(row.name ?? ''),
      }));
    if (!homes.length) throw new Error('米家账号下没有可用家庭。');
    return homes;
  }
  async scenes(home: Home, signal: AbortSignal): Promise<Json[]> {
    const result = await this.cloud.call(
      '/app/appgateway/miot/appsceneservice/AppSceneService/GetSceneList',
      {
        home_id: home.home_id,
        owner_uid: home.uid,
        get_type: 2,
        app_version: 17,
      },
      signal,
    );
    if (!Array.isArray(result.result?.scene_info_list))
      throw new Error('米家规则列表无效，未将读取失败当作空列表。');
    return result.result.scene_info_list;
  }
  async catalog(home: Home, signal: AbortSignal): Promise<Json[]> {
    const result = await this.cloud.call(
      '/app/appgateway/miot/appsceneservice/AppSceneService/GetSceneTCAConfigV3',
      { home_id: home.home_id },
      signal,
    );
    if (!Array.isArray(result.result?.TCA_list?.model_TCA_list))
      throw new Error('米家条件目录无效。');
    return result.result.TCA_list.model_TCA_list;
  }
  async edit(home: Home, scene: Json, signal: AbortSignal): Promise<void> {
    await this.cloud.call(
      '/app/appgateway/miot/appsceneservice/AppSceneService/Edit',
      { ...scene, owner_uid: home.uid },
      signal,
    );
  }
}
const canonical = (value: any): string =>
  JSON.stringify(
    value === undefined
      ? null
      : Array.isArray(value)
        ? value.map((item) => JSON.parse(canonical(item)))
        : value && typeof value === 'object'
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, JSON.parse(canonical(value[key]))]),
            )
          : value,
  );
const equal = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const conditions = (scene?: Json): Json[] =>
  Array.isArray(scene?.scene_condition?.conditions)
    ? scene.scene_condition.conditions
    : [];
const express = (scene: Json) => scene.scene_condition?.express;
const isAnd = (value: unknown) => value === 0 || value === '0';
const truth = (value: unknown) =>
  value === true ||
  value === 1 ||
  (typeof value === 'string' &&
    ['true', '1'].includes(value.toLowerCase()));
const sameLamp = (condition: Json, lamp: Json) =>
  condition.src === lamp.src &&
  String(condition.sc_id) === String(lamp.sc_id) &&
  condition.key === lamp.key &&
  (!condition.extra_json?.did ||
    !lamp.extra_json?.did ||
    String(condition.extra_json.did) === String(lamp.extra_json.did));
const matches = (condition: Json, lamp: Json) =>
  sameLamp(condition, lamp) && truth(condition.value_json);
const location = (scene?: Json) =>
  scene?.local_dev === undefined || scene.local_dev === null
    ? 'unknown'
    : equal(scene.local_dev, '') ||
        equal(scene.local_dev, []) ||
        equal(scene.local_dev, {})
      ? 'cloud'
      : 'gateway_local';
const note =
  'local_dev 为空表示规则未绑定网关本地执行，即云端执行；不能据此声称网关离线执行。';
function sceneSummary(scene: Json) {
  const actions: Json[] = Array.isArray(scene.scene_action?.actions)
    ? scene.scene_action.actions
    : [];
  return {
    scene_id: String(scene.scene_id),
    name: scene.name,
    enable: scene.enable,
    type: scene.type,
    local_dev: scene.local_dev,
    execution_location: location(scene),
    condition_express: express(scene),
    condition_count: conditions(scene).length,
    conditions: conditions(scene).map((c) => ({
      src: c.src,
      key: c.key,
      sc_id: c.sc_id,
      from: c.from,
      value_type: c.value_type,
    })),
    action_count: actions.length,
    actions: actions.map((a) => ({
      type: a.type,
      from: a.from,
      protocol_type: a.protocol_type,
      has_payload: Boolean(a.payload_json || a.payload),
    })),
  };
}
function entries(model: Json): Json[] {
  return model.value && typeof model.value === 'object'
    ? Object.values(model.value).flatMap((value) =>
        Array.isArray(value) ? value : [],
      )
    : [];
}
function shortKey(key: string, model: string): string {
  const prefix = `prop.${model}.`;
  return key.startsWith(prefix) ? 'prop.' + key.slice(prefix.length) : key;
}
function lampFrom(models: Json[], did: string): Json {
  const found = models.flatMap((model) =>
    Array.isArray(model.dids) && model.dids.map(String).includes(did)
      ? entries(model)
          .filter((entry) => String(entry.sc_id) === '110295')
          .map((entry) => ({ model, entry }))
      : [],
  );
  if (found.length !== 1)
    throw new Error('在米家真实条件目录中无法唯一确定该灯的开启条件。');
  const { model, entry } = found[0];
  if (!truth(entry.value))
    throw new Error('条件目录中的灯开启值不符合预期，拒绝修改。');
  return {
    id: 0,
    order: 0,
    src: 'device',
    key: shortKey(String(entry.key ?? ''), String(model.model ?? '')),
    extra: '',
    name: String(entry.name ?? '打开'),
    value: '',
    value_type: Number(entry.value_type ?? 4),
    extra_json: {
      device_name: String(model.ptName ?? '灯'),
      did,
      model: String(model.model ?? ''),
    },
    value_json: true,
    protocol_type: Number(entry.protocol_type ?? 2),
    sc_id: Number(entry.sc_id),
    from: 1,
    value_operation: Number(entry.value_operation ?? 0),
    std_sc_id: '',
    duration: 0,
    option_ids: [],
    data_ver: 0,
  };
}
export function verifyUpdate(
  before: Json,
  after: Json | undefined,
  lamp: Json,
  previouslyPresent: boolean,
  beforeList: Json[],
  afterList: Json[],
): Json {
  const original = new Map<string, number>();
  for (const row of conditions(before)) {
    const key = canonical(row);
    original.set(key, (original.get(key) ?? 0) + 1);
  }
  let unexpected = 0,
    added = 0;
  for (const row of conditions(after)) {
    const key = canonical(row);
    if ((original.get(key) ?? 0) > 0)
      original.set(key, original.get(key)! - 1);
    else if (matches(row, lamp) && added++ === 0) {
      /* One requested addition. */
    } else unexpected++;
  }
  const preserved =
    [...original.values()].every((count) => count === 0) &&
    unexpected === 0 &&
    conditions(after).length ===
      conditions(before).length + (previouslyPresent ? 0 : 1);
  const count = conditions(after).filter((c) => matches(c, lamp)).length;
  const fields: Json = {
    scene_found: Boolean(after),
    original_conditions_preserved: preserved,
    original_actions_preserved: equal(
      after?.scene_action,
      before.scene_action,
    ),
    original_triggers_preserved: equal(
      after?.scene_trigger,
      before.scene_trigger,
    ),
    enable_preserved: equal(after?.enable, before.enable),
    type_preserved: equal(after?.type, before.type),
    local_dev_preserved: equal(after?.local_dev, before.local_dev),
    conditions_only_added: preserved && count === 1,
    lamp_condition_present: count === 1,
    lamp_condition_count: count,
    condition_ids: conditions(after).map((c) => c.id),
    condition_express: after ? express(after) : null,
    no_new_scene_created:
      equal(
        beforeList.map((s) => String(s.scene_id)).sort(),
        afterList.map((s) => String(s.scene_id)).sort(),
      ) &&
      afterList.some(
        (s) => String(s.scene_id) === String(before.scene_id),
      ),
    duplicate_rule_created: afterList.some(
      (row) =>
        !beforeList.some(
          (old) => String(old.scene_id) === String(row.scene_id),
        ) && row.name === before.name,
    ),
    execution_location: location(after),
    execution_note: note,
  };
  fields.condition_verified = Boolean(
    preserved && count === 1 && after && isAnd(express(after)),
  );
  fields.ok = Boolean(
    fields.condition_verified &&
    fields.no_new_scene_created &&
    !fields.duplicate_rule_created &&
    fields.original_actions_preserved &&
    fields.original_triggers_preserved &&
    fields.enable_preserved &&
    fields.type_preserved &&
    fields.local_dev_preserved,
  );
  fields.errors = fields.ok
    ? []
    : [
        '回读结果未通过原条件、动作、触发器、执行位置与规则集合验证，未声称修改成功。',
      ];
  return fields;
}
export const automationSchema = z
  .object({
    command: z.enum(['list', 'catalog', 'ensure-lamp-condition']),
    scene_id: z
      .string()
      .regex(/^[a-zA-Z0-9_.:-]{1,128}$/)
      .optional(),
    lamp_did: z
      .string()
      .regex(/^[a-zA-Z0-9_.:-]{1,128}$/)
      .optional(),
    dry_run: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.command !== 'ensure-lamp-condition' ||
      Boolean(value.scene_id && value.lamp_did),
  );
export type AutomationArgs = z.infer<typeof automationSchema>;
const queues = new Map<string, Promise<unknown>>();
export function runAutomation(
  home: string,
  directory: string,
  args: AutomationArgs,
  signal: AbortSignal,
  client: SceneClient = new CloudScenes(new OAuthCloud(home)),
): Promise<unknown> {
  const previous = queues.get(directory) ?? Promise.resolve();
  const current = previous
    .catch(() => {})
    .then(() => perform(client, directory, args, signal));
  queues.set(directory, current);
  void current
    .finally(() => {
      if (queues.get(directory) === current) queues.delete(directory);
    })
    .catch(() => {});
  return current;
}
async function perform(
  client: SceneClient,
  directory: string,
  args: AutomationArgs,
  signal: AbortSignal,
): Promise<unknown> {
  signal.throwIfAborted();
  let editAttempted = false;
  try {
    const homes = await client.homes(signal);
    if (args.command === 'list') {
      const rows = [];
      for (const home of homes) {
        const scenes = await client.scenes(home, signal);
        rows.push({
          home_id: home.home_id,
          name: home.name,
          scene_count: scenes.length,
          scenes: scenes.map(sceneSummary),
        });
      }
      return { status: 'ok', homes: rows };
    }
    if (args.command === 'catalog') {
      const home = homes[0],
        models = await client.catalog(home, signal);
      const selected = models
        .filter(
          (model) =>
            !args.lamp_did ||
            (model.dids ?? []).map(String).includes(args.lamp_did),
        )
        .map((model) => ({
          model: model.model,
          pt_name: model.ptName,
          pt_id: model.ptId,
          device_count: model.dids?.length ?? 0,
          did_matched: Boolean(args.lamp_did),
          conditions: entries(model)
            .filter((entry) => String(entry.sc_id) === '110295')
            .map((entry) => ({
              sc_id: entry.sc_id,
              name: entry.name,
              key: shortKey(
                String(entry.key ?? ''),
                String(model.model ?? ''),
              ),
              value: entry.value,
              value_type: entry.value_type,
              protocol_type: entry.protocol_type,
            })),
        }))
        .filter((model) => model.conditions.length);
      return {
        status: selected.length ? 'ok' : 'not_found',
        home: { home_id: home.home_id, name: home.name },
        models: selected,
      };
    }
    const targets: { home: Home; before: Json; scenes: Json[] }[] = [];
    for (const home of homes) {
      const scenes = await client.scenes(home, signal);
      for (const scene of scenes)
        if (String(scene.scene_id) === args.scene_id)
          targets.push({
            home,
            before: structuredClone(scene),
            scenes: structuredClone(scenes),
          });
    }
    if (targets.length !== 1)
      throw new Error('无法唯一找到目标规则，未做任何写入。');
    const { home, before, scenes } = targets[0];
    const lamp = lampFrom(
      await client.catalog(home, signal),
      args.lamp_did!,
    );
    if (
      !before.scene_condition ||
      !Array.isArray(before.scene_condition.conditions) ||
      (express(before) !== undefined &&
        express(before) !== null &&
        !isAnd(express(before)))
    )
      throw new Error('既有规则不是有效的 AND 条件，拒绝自动修改。');
    const present = conditions(before).filter((c) => matches(c, lamp));
    if (
      present.length > 1 ||
      conditions(before).some(
        (c) => sameLamp(c, lamp) && !truth(c.value_json),
      )
    )
      throw new Error('灯条件重复或已有灯关闭条件，拒绝自动修改。');
    const common = {
      scene_id: args.scene_id,
      scene_name: before.name,
      execution_location: location(before),
      execution_note: note,
      previously_present: present.length === 1,
      generated_at: new Date().toISOString(),
    };
    if (args.dry_run)
      return {
        ...common,
        status: 'dry_run',
        edit_called: false,
        condition_verified: false,
        planned_action: present.length ? 'noop' : 'add_condition',
        planned_condition: {
          key: lamp.key,
          sc_id: lamp.sc_id,
          value_json: lamp.value_json,
        },
        dry_run: true,
      };
    let afterList = scenes,
      backup: string | null = null,
      edited = false;
    if (!present.length) {
      const updated = structuredClone(before);
      updated.scene_condition.conditions.push({
        ...lamp,
        order: conditions(before).length + 1,
      });
      updated.scene_condition.express ??= 0;
      backup = `mihome-scene-${args.scene_id}-${randomUUID()}.json`;
      try {
        await writePrivate(
          join(directory, 'automation-backups', backup),
          before,
        );
      } catch {
        throw new Error('原规则备份保存失败，未提交修改。');
      }
      signal.throwIfAborted();
      try {
        editAttempted = true;
        await client.edit(home, updated, signal);
        edited = true;
        afterList = await client.scenes(home, signal);
      } catch {
        try {
          afterList = await client.scenes(home, signal);
        } catch {
          return {
            ...common,
            status: 'unconfirmed',
            error_code: 'edit_result_unknown',
            edit_called: true,
            condition_verified: false,
            backup_file: backup,
            errors: [
              '写入结果未知，回读失败；请人工检查，未自动重试写入。',
            ],
          };
        }
        edited = true;
      }
    }
    const after = afterList.find(
        (scene) => String(scene.scene_id) === args.scene_id,
      ),
      verification = verifyUpdate(
        before,
        after,
        lamp,
        present.length === 1,
        scenes,
        afterList,
      );
    const report = {
      ...common,
      ...verification,
      status: verification.ok ? 'verified' : 'verification_failed',
      edit_called: edited,
      idempotent: !edited && verification.ok,
      planned_action: present.length ? 'noop' : 'add_condition',
      backup_file: backup,
      dry_run: false,
    };
    try {
      await writePrivate(
        join(directory, 'mihome-automation-result.json'),
        report,
      );
    } catch {
      return {
        ...report,
        report_saved: false,
        errors: [
          ...verification.errors,
          '验收报告保存失败，以上为实际回读结果。',
        ],
      };
    }
    return report;
  } catch (error) {
    if (signal.aborted) throw new Error('米家自动化调用已取消。');
    // All public errors above are fixed local messages; never forward transport responses or credentials.
    return {
      status: editAttempted ? 'unconfirmed' : 'failed',
      scene_id: args.scene_id ?? null,
      edit_called: editAttempted,
      condition_verified: false,
      errors: [
        error instanceof Error ? error.message : '米家自动化调用失败。',
      ],
    };
  }
}
