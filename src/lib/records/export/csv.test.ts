import { describe, expect, it } from 'vitest';
import { CSV_BOM, csvChunks, csvDelimiter, csvLine, neutraliseFormula } from './csv';

describe('csvDelimiter', () => {
  it('is ; for lv and , otherwise', () => {
    expect(csvDelimiter('lv')).toBe(';');
    expect(csvDelimiter('en')).toBe(',');
  });
});

describe('csvLine', () => {
  it('quotes fields holding the delimiter, quotes or line breaks', () => {
    expect(csvLine(['a,b', 'say "hi"', 'x\ny', 'plain'], ',')).toBe(
      '"a,b","say ""hi""","x\ny",plain\r\n',
    );
    expect(csvLine(['a,b', 'c;d'], ';')).toBe('a,b;"c;d"\r\n');
  });

  it('writes numbers plainly and null as empty', () => {
    expect(csvLine([12.5, -3, 0, null, 'z'], ';')).toBe('12.5;-3;0;;z\r\n');
  });

  it('neutralises text that would run as a formula', () => {
    expect(neutraliseFormula('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(neutraliseFormula('@x')).toBe("'@x");
    expect(neutraliseFormula('-cmd')).toBe("'-cmd");
    expect(neutraliseFormula('-5')).toBe('-5');
    expect(neutraliseFormula('note')).toBe('note');
    expect(csvLine(['+1+1'], ',')).toBe("'+1+1\r\n");
  });
});

describe('csvChunks', () => {
  it('starts with the BOM and header, then streams the rows lazily', async () => {
    let pulled = 0;
    async function* rows() {
      pulled++;
      yield ['a', 1];
      pulled++;
      yield ['b', null];
    }
    const it = csvChunks(['Name', 'Sum'], rows(), ';');
    expect((await it.next()).value).toBe(`${CSV_BOM}Name;Sum\r\n`);
    expect(pulled).toBe(0);
    const rest: string[] = [];
    for await (const c of it) rest.push(c);
    expect(rest).toEqual(['a;1\r\n', 'b;\r\n']);
  });
});
