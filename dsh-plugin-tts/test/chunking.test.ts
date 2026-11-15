import { expect, test } from 'bun:test';
import { splitText } from '../src/chunking.js';

test('splitText keeps a URL inside one chunk', () => {
  const url = 'https://example.com/docs/v1';
  const parts = splitText(
    `先看 ${url} 再继续说完这句话。`,
    16,
  ) as string[];
  expect(parts.filter((part) => part.includes(url))).toHaveLength(1);
  expect(parts.join('')).toContain(url);
});
