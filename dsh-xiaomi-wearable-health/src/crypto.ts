// Mi Fitness protocol primitives ported from mifit; see THIRD_PARTY_NOTICES.
import { createHash, randomBytes } from 'node:crypto';
export class Rc4 {
  private state = Uint8Array.from({ length: 256 }, (_, n) => n);
  private i = 0;
  private j = 0;
  constructor(key: Uint8Array) {
    if (!key.length) throw new Error('Empty RC4 key');
    let j = 0;
    for (let i = 0; i < 256; i++) {
      j = (j + this.state[i]! + key[i % key.length]!) & 255;
      [this.state[i], this.state[j]] = [this.state[j]!, this.state[i]!];
    }
    this.apply(new Uint8Array(1024));
  }
  apply(value: Uint8Array): Buffer {
    return Buffer.from(
      value.map((byte) => {
        this.i = (this.i + 1) & 255;
        this.j = (this.j + this.state[this.i]!) & 255;
        [this.state[this.i], this.state[this.j]] = [
          this.state[this.j]!,
          this.state[this.i]!,
        ];
        return (
          byte ^ this.state[(this.state[this.i]! + this.state[this.j]!) & 255]!
        );
      }),
    );
  }
}
export function nonce(now = Date.now()): string {
  const value = Buffer.alloc(12);
  randomBytes(8).copy(value);
  value.writeInt32BE(Math.floor(now / 60_000), 8);
  return value.toString('base64');
}
export function signedNonce(security: string, value: string): string {
  return createHash('sha256')
    .update(
      Buffer.concat([
        Buffer.from(security, 'base64'),
        Buffer.from(value, 'base64'),
      ]),
    )
    .digest('base64');
}
export function signature(
  path: string,
  params: Record<string, string>,
  signed: string,
): string {
  return createHash('sha1')
    .update(
      [
        'GET',
        path,
        ...Object.keys(params)
          .sort()
          .map((key) => `${key}=${params[key]}`),
        signed,
      ].join('&'),
    )
    .digest('base64');
}
export function encryptQuery(
  path: string,
  data: unknown,
  value: string,
  security: string,
): Record<string, string> {
  const signed = signedNonce(security, value),
    plain: Record<string, string> = { data: JSON.stringify(data) };
  plain.rc4_hash__ = signature(path, plain, signed);
  const cipher = new Rc4(Buffer.from(signed, 'base64'));
  const encrypted = Object.fromEntries(
    Object.keys(plain)
      .sort()
      .map((key) => [
        key,
        cipher.apply(Buffer.from(plain[key]!)).toString('base64'),
      ]),
  );
  return {
    ...encrypted,
    signature: signature(path, encrypted, signed),
    _nonce: value,
  };
}
export function decrypt(
  body: string,
  value: string,
  security: string,
): unknown {
  return JSON.parse(
    new Rc4(Buffer.from(signedNonce(security, value), 'base64'))
      .apply(Buffer.from(body, 'base64'))
      .toString('utf8'),
  );
}
