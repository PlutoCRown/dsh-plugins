export const OFFICIAL_REPOSITORY =
  'https://github.com/XiaoMi/xiaomi-miloco.git';
export const OFFICIAL_LICENSE =
  'https://github.com/XiaoMi/xiaomi-miloco/blob/main/LICENSE.md';
export const DEFAULT_REVISION = '05cdb1c77310afcfb77e64349bfb5efbeebded05';
export interface ServerPolicy {
  mode: 'managed' | 'external';
  autoStart: boolean;
  port: number;
  ref: string;
}
export interface ServerRelease {
  id: string;
  revision: string;
  ref: string;
  installedAt: string;
}
export interface ServerInstallation {
  active?: ServerRelease;
  previous?: ServerRelease;
}
export interface ServerStatus {
  policy: ServerPolicy;
  installed: boolean;
  release?: ServerRelease;
  phase:
    | 'idle'
    | 'checking'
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
  dashboardUrl?: string;
}
