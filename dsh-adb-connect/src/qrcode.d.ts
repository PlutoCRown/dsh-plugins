declare module 'qrcode' {
  export interface QrStringOptions {
    type: 'svg';
    margin?: number;
    errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H';
  }
  export function toString(
    text: string,
    options: QrStringOptions,
  ): Promise<string>;
}
