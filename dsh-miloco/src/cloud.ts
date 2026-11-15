import {
  createCipheriv,
  createDecipheriv,
  publicEncrypt,
  constants,
  randomBytes,
} from 'node:crypto';
import { join } from 'node:path';

// Public protocol parameters used by Xiaomi's Miloco OAuth endpoint, not account secrets.
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAzH220YGgZOlXJ4eSleFb
Beylq4qHsVNzhPTUTy/caDb4a3GzqH6SX4GiYRilZZZrjjU2ckkr8GM66muaIuJw
r8ZB9SSY3Hqwo32tPowpyxobTN1brmqGK146X6JcFWK/QiUYVXZlcHZuMgXLlWyn
zTMVl2fq7wPbzZwOYFxnSRh8YEnXz6edHAqJqLEqZMP00bNFBGP+yc9xmc7ySSyw
OgW/muVzfD09P2iWhl3x8N+fBBWpuI5HjvyQuiX8CZg3xpEeCV8weaprxMxR0epM
3l7T6rJuPXR1D7yhHaEQj2+dyrZTeJO8D8SnOgzV5j4bp1dTunlzBXGYVjqDsRhZ
qQIDAQAB
-----END PUBLIC KEY-----`;
export async function accessToken(home: string): Promise<string> {
  // Read the live database in read-only mode; do not copy OAuth credentials to plugin settings.
  const { DatabaseSync } = await import('node:sqlite');
  let db: InstanceType<typeof DatabaseSync> | undefined;
  try {
    db = new DatabaseSync(join(home, 'miloco.db'), { readOnly: true });
    const row = db
      .prepare('SELECT value FROM kv WHERE key=?')
      .get('MIOT_TOKEN_INFO_KEY');
    const token = row ? JSON.parse(String(row.value)).access_token : undefined;
    if (typeof token !== 'string' || !token.trim()) throw new Error();
    return token;
  } catch {
    throw new Error(
      '无法读取已授权的 Miloco 账号，请先在 Miloco 完成米家绑定。',
    );
  } finally {
    db?.close();
  }
}
export class OAuthCloud {
  private key = randomBytes(16);
  private secret = publicEncrypt(
    { key: PUBLIC_KEY, padding: constants.RSA_PKCS1_PADDING },
    this.key,
  ).toString('base64');
  constructor(
    private home: string,
    private transport: typeof fetch = fetch,
    private token = () => accessToken(home),
  ) {}
  encode(value: unknown): string {
    const cipher = createCipheriv('aes-128-cbc', this.key, this.key);
    return Buffer.concat([
      cipher.update(JSON.stringify(value)),
      cipher.final(),
    ]).toString('base64');
  }
  decode(value: string): Record<string, any> {
    const cipher = createDecipheriv('aes-128-cbc', this.key, this.key);
    return JSON.parse(
      Buffer.concat([
        cipher.update(Buffer.from(value, 'base64')),
        cipher.final(),
      ]).toString(),
    );
  }
  async call(
    path: string,
    value: unknown,
    signal: AbortSignal,
  ): Promise<Record<string, any>> {
    // Mutating scene Edit is never automatically retried. The caller recovers by reading state.
    const token = await this.token();
    let response: Response;
    try {
      response = await this.transport('https://mico.api.mijia.tech' + path, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'text/plain',
          'User-Agent': 'mico/docker',
          'X-Client-BizId': 'micoapi',
          'X-Encrypt-Type': '1',
          'X-Client-AppId': '2882303761520431603',
          'X-Client-Secret': this.secret,
          Authorization: `Bearer${token}`,
        },
        body: this.encode(value),
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      });
    } catch {
      throw new Error(
        signal.aborted
          ? '米家自动化调用已取消。'
          : '米家自动化连接失败，请检查网络。',
      );
    }
    if (!response.ok)
      throw new Error(
        response.status === 429
          ? '米家接口限流，请稍后重试。'
          : '米家自动化请求失败，请检查授权和网络。',
      );
    try {
      const result = this.decode(await response.text());
      if (result.code !== 0) throw new Error();
      return result;
    } catch {
      throw new Error('米家自动化响应无效，未确认操作成功。');
    }
  }
}
