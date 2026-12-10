import { describe, expect, it } from 'vitest';
import { isPhpArray, phpGet, phpUnserialize, PhpUnserializeError, type PhpValue } from './php';

/** A plain JS view of a value, for comparing. */
function plain(v: PhpValue): unknown {
  if (!isPhpArray(v)) return v;
  return v.entries.map(([k, x]) => [k, plain(x)]);
}

describe('phpUnserialize', () => {
  it('reads scalars and null', () => {
    expect(phpUnserialize('N;')).toBeNull();
    expect(phpUnserialize('b:1;')).toBe(true);
    expect(phpUnserialize('b:0;')).toBe(false);
    expect(phpUnserialize('i:-42;')).toBe(-42);
    expect(phpUnserialize('d:1.5;')).toBe(1.5);
    expect(phpUnserialize('d:-0.25;')).toBe(-0.25);
    expect(phpUnserialize('s:3:"abc";')).toBe('abc');
    expect(phpUnserialize('s:0:"";')).toBe('');
  });

  it('counts string lengths in UTF-8 bytes and keeps quotes and semicolons inside', () => {
    // "Rīga" is 5 bytes; the next value holds a quote and a semicolon.
    expect(phpUnserialize('s:5:"Rīga";')).toBe('Rīga');
    expect(phpUnserialize('s:6:"a";"b;";')).toBe('a";"b;');
  });

  it('reads nested arrays with int and string keys, in order', () => {
    const v = phpUnserialize('a:2:{s:1:"b";a:1:{i:0;s:1:"x";}i:7;N;}');
    expect(plain(v)).toEqual([
      ['b', [[0, 'x']]],
      [7, null],
    ]);
    expect(isPhpArray(v) && phpGet(v, '7')).toBeNull();
    expect(isPhpArray(v) && phpGet(v, 'missing')).toBeUndefined();
  });

  it('reads an itcrm Changes map', () => {
    const raw =
      'a:2:{s:19:"2024-02-01 09:30:00";a:2:{s:6:"Status";i:-1;s:4:"User";s:7:"2 alice";}' +
      's:19:"2024-01-15 08:00:00";a:2:{s:9:"TextOrder";s:19:"Old &rarr; New<br/>";s:4:"User";s:5:"3 bob";}}';
    expect(plain(phpUnserialize(raw))).toEqual([
      [
        '2024-02-01 09:30:00',
        [
          ['Status', -1],
          ['User', '2 alice'],
        ],
      ],
      [
        '2024-01-15 08:00:00',
        [
          ['TextOrder', 'Old &rarr; New<br/>'],
          ['User', '3 bob'],
        ],
      ],
    ]);
  });

  it.each([
    ['O:8:"stdClass":0:{}', 'object'],
    ['C:3:"Foo":0:{}', 'custom object'],
    ['a:1:{i:0;r:1;}', 'reference'],
    ['s:5:"abc";', 'wrong length'],
    ['s:2:"abc";', 'length too short'],
    ['i:1', 'missing semicolon'],
    ['i:1.5;', 'float as int'],
    ['b:2;', 'bad boolean'],
    ['a:2:{i:0;i:1;}', 'missing entry'],
    ['a:1:{a:0:{}i:1;}', 'array as key'],
    ['i:1;i:2;', 'trailing data'],
    ['', 'empty'],
    ['i:99999999999999999999;', 'unsafe integer'],
  ])('refuses %s (%s)', (input) => {
    expect(() => phpUnserialize(input)).toThrow(PhpUnserializeError);
  });

  it('refuses nesting deeper than the limit', () => {
    const deep = 'a:1:{i:0;'.repeat(40) + 'N;' + '}'.repeat(40);
    expect(() => phpUnserialize(deep)).toThrow(/too deep/);
  });
});
