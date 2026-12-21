import { phoneMessage } from './message.js';
import type { DeviceMessage } from './schema.js';

export interface AgentHandle {
  inject(message: unknown): void;
  followup(message: unknown): void;
  steer(message: unknown): void;
}
export interface SessionController {
  resolveAgent(
    sessionId: string,
  ): Promise<{ error?: unknown; agent?: AgentHandle }>;
}
export type CreateUserMessage = (input: {
  content: { type: 'text'; text: string }[];
  source: {
    kind: string;
    form: 'notice';
    summary: string;
    rpcId: string;
    clientTimeZone: string;
  };
}) => unknown;
export async function resolveAgent(
  controller: SessionController,
  sessionId: string,
): Promise<AgentHandle> {
  const result = await controller.resolveAgent(sessionId);
  if (result.error || !result.agent)
    throw new Error('当前会话无法访问，请先打开一个已有会话。');
  return result.agent;
}
export async function deliverConnection(
  controller: SessionController,
  event: DeviceMessage,
  createUserMessage: CreateUserMessage,
): Promise<void> {
  const { session_id, message_mode } = event;
  if (message_mode === 'none') return;
  const agent = await resolveAgent(controller, session_id);
  agent[message_mode](
    createUserMessage({
      content: [{ type: 'text', text: JSON.stringify(phoneMessage(event)) }],
      source: {
        kind: 'phone-context',
        form: 'notice',
        summary: '手机已通过 ADB 连接',
        rpcId: event.id,
        clientTimeZone: 'Asia/Shanghai',
      },
    }),
  );
}
