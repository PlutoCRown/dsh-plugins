export const OFFICIAL_REPOSITORY =
  'https://github.com/XiaoMi/xiaomi-miloco.git';
export const OFFICIAL_LICENSE =
  'https://github.com/XiaoMi/xiaomi-miloco/blob/main/LICENSE.md';
export interface ServerPolicy {
  mode: 'managed' | 'external';
  autoStart: boolean;
  port: number;
}
export interface ServerStatus {
  policy: ServerPolicy;
  installed: boolean;
  phase:
    | 'idle'
    | 'downloading'
    | 'python'
    | 'web'
    | 'verifying'
    | 'starting'
    | 'running'
    | 'stopping'
    | 'failed'
    | 'cancelled';
  busy: boolean;
  running: boolean;
  message: string;
  logPath: string;
  repository: string;
  license: string;
}
