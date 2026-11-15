import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PROVIDER, RANK, SERVICE } from './constants.js';
import { parseSkillFile } from './frontmatter.js';

const USER = { modelInvocable: false, userInvocable: true };
const AGENT = { modelInvocable: true, userInvocable: false };

interface PolicySkill {
  name: string;
  path: string;
  description: string;
  whenToUse?: string;
}
interface PolicyService {
  policyFor(
    preset: string,
  ): Promise<{ off: string[]; user: PolicySkill[]; agent: PolicySkill[] }>;
  watch(listener: () => void): () => void;
}

interface PolicyContext {
  logger?: { warn(message: string): void };
  get(name: string): unknown;
  skills: {
    registerProvider(
      create: (control: { signal: AbortSignal; invalidate(): void }) => unknown,
    ): () => void;
  };
  effect(setup: () => void | (() => void)): unknown;
}

async function fileSkill(skill: string, path: string, invocation: typeof USER) {
  const { fields, body } = parseSkillFile(await readFile(path, 'utf8'));
  return {
    name: skill,
    description: fields.description?.trim() || skill,
    ...(fields.whenToUse?.trim() ? { whenToUse: fields.whenToUse } : {}),
    invocation: { ...invocation },
    source: PROVIDER,
    provider: PROVIDER,
    path,
    resourceBase: { kind: 'directory', path: dirname(path) },
    content: body.trim(),
  };
}

/**
 * Mode-scoped provider. An `off` entry is invocable by nobody and outranks the real skill.
 * `user` and `agent` republish the current file with one side turned off. Files are not moved.
 */
export const name = 'plutocrown-skill-manager-policy';
export const inject = ['skills'];

export function apply(ctx: PolicyContext, config: { preset?: string }): void {
  const preset = typeof config?.preset === 'string' ? config.preset : '';
  let warned = false;
  const warn = (error: unknown) => {
    if (!warned)
      ctx.logger?.warn(
        `Skill 设置没有应用到 ${preset}：${error instanceof Error ? error.message : String(error)}`,
      );
    warned = true;
  };
  ctx.effect(() =>
    ctx.skills.registerProvider((control) => {
      let stop: (() => void) | undefined;
      const watch = () => {
        if (stop === undefined) {
          const service = ctx.get(SERVICE) as PolicyService | undefined;
          stop = service?.watch(() => control.invalidate());
        }
      };
      control.signal.addEventListener('abort', () => stop?.());
      return {
        name: PROVIDER,
        async list() {
          watch();
          const service = ctx.get(SERVICE) as PolicyService | undefined;
          if (service === undefined || preset === '') return [];
          try {
            const policy = await service.policyFor(preset);
            const off = policy.off.map((skill) => ({
              name: skill,
              description: skill,
              invocation: { modelInvocable: false, userInvocable: false },
              source: PROVIDER,
              provider: PROVIDER,
              rank: RANK,
              locator: { kind: 'off' },
            }));
            const filed = (skills: PolicySkill[], mode: 'user' | 'agent') =>
              skills.map((skill) => ({
                name: skill.name,
                description: skill.description,
                ...(skill.whenToUse === undefined
                  ? {}
                  : { whenToUse: skill.whenToUse }),
                invocation: { ...(mode === 'user' ? USER : AGENT) },
                source: PROVIDER,
                provider: PROVIDER,
                rank: RANK,
                path: skill.path,
                resourceBase: { kind: 'directory', path: dirname(skill.path) },
                locator: { kind: 'file', mode, path: skill.path },
              }));
            return [
              ...off,
              ...filed(policy.user, 'user'),
              ...filed(policy.agent, 'agent'),
            ];
          } catch (error) {
            warn(error);
            return [];
          }
        },
        async get(candidate: {
          name?: string;
          locator?: { kind?: string; mode?: 'user' | 'agent'; path?: string };
        }) {
          if (
            candidate.locator?.kind !== 'file' ||
            candidate.locator.path === undefined ||
            candidate.locator.mode === undefined
          )
            return undefined;
          try {
            return await fileSkill(
              candidate.name ?? '',
              candidate.locator.path,
              candidate.locator.mode === 'user' ? USER : AGENT,
            );
          } catch (error) {
            warn(error);
            return undefined;
          }
        },
      };
    }),
  );
}
