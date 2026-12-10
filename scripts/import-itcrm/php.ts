/**
 * A small reader for PHP `serialize()` output (LIT-35 step 20): the itcrm `Changes` column.
 * Scalars, null and arrays only; objects (`O:`, `C:`), references (`r:`, `R:`) and anything
 * else are refused, so a crafted value can never instantiate anything or loop. String lengths
 * are UTF-8 byte counts, as PHP writes them.
 */

export type PhpValue = null | boolean | number | string | PhpArray;

/** A PHP array: its entries in their serialized order. */
export interface PhpArray {
  readonly kind: 'array';
  readonly entries: ReadonlyArray<readonly [string | number, PhpValue]>;
}

export class PhpUnserializeError extends Error {}

const MAX_DEPTH = 32;

export function phpUnserialize(input: string): PhpValue {
  const buf = Buffer.from(input, 'utf8');
  let pos = 0;

  const fail = (what: string): never => {
    throw new PhpUnserializeError(`${what} at byte ${pos}`);
  };
  const expect = (ch: string) => {
    if (buf[pos] !== ch.charCodeAt(0)) fail(`expected "${ch}"`);
    pos++;
  };
  /** Bytes up to (not including) `end`, which is consumed. */
  const until = (end: string): string => {
    const at = buf.indexOf(end.charCodeAt(0), pos);
    if (at < 0) fail(`missing "${end}"`);
    const s = buf.toString('latin1', pos, at);
    pos = at + 1;
    return s;
  };
  const int = (raw: string): number => {
    if (!/^-?\d+$/.test(raw)) fail(`bad integer "${raw}"`);
    const n = Number(raw);
    if (!Number.isSafeInteger(n)) fail(`integer out of range "${raw}"`);
    return n;
  };

  const value = (depth: number): PhpValue => {
    if (depth > MAX_DEPTH) fail('nesting too deep');
    const tag = String.fromCharCode(buf[pos] ?? 0);
    pos++;
    if (tag === 'N') {
      expect(';');
      return null;
    }
    expect(':');
    switch (tag) {
      case 'b': {
        const raw = until(';');
        if (raw !== '0' && raw !== '1') fail(`bad boolean "${raw}"`);
        return raw === '1';
      }
      case 'i':
        return int(until(';'));
      case 'd': {
        const raw = until(';');
        if (raw === 'INF') return Infinity;
        if (raw === '-INF') return -Infinity;
        if (raw === 'NAN') return NaN;
        const n = Number(raw);
        if (raw.trim() === '' || Number.isNaN(n)) fail(`bad float "${raw}"`);
        return n;
      }
      case 's': {
        const len = int(until(':'));
        if (len < 0) fail('negative string length');
        expect('"');
        if (pos + len > buf.length) fail('string runs past the end');
        const s = buf.toString('utf8', pos, pos + len);
        pos += len;
        expect('"');
        expect(';');
        return s;
      }
      case 'a': {
        const n = int(until(':'));
        if (n < 0) fail('negative array size');
        expect('{');
        const entries: [string | number, PhpValue][] = [];
        for (let i = 0; i < n; i++) {
          const k = value(depth + 1);
          if (typeof k !== 'string' && typeof k !== 'number')
            fail('array key is not int or string');
          entries.push([k as string | number, value(depth + 1)]);
        }
        expect('}');
        return { kind: 'array', entries };
      }
      default:
        return fail(`unsupported type "${tag}"`);
    }
  };

  const v = value(0);
  if (pos !== buf.length) fail('trailing data');
  return v;
}

export function isPhpArray(v: PhpValue): v is PhpArray {
  return typeof v === 'object' && v !== null && v.kind === 'array';
}

/** The value under `key` (PHP compares int and numeric-string keys alike). */
export function phpGet(arr: PhpArray, key: string): PhpValue | undefined {
  for (const [k, v] of arr.entries) if (String(k) === key) return v;
  return undefined;
}
