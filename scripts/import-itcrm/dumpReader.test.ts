import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dumpReaderFromText, parseDump, splitStatements } from './dumpReader';
import { openSource, SourceError } from './reader';
import { loadSource } from './source';

/** A synthetic mysqldump in MariaDB's default shape (no column lists in INSERT). */
const DUMP = `-- MariaDB dump 10.19  Distrib 10.11.6-MariaDB
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET NAMES utf8mb4 */;
DROP TABLE IF EXISTS \`Users\`;
CREATE TABLE \`Users\` (
  \`ID\` int(11) NOT NULL AUTO_INCREMENT,
  \`Login\` varchar(32) NOT NULL DEFAULT '',
  \`Color\` varchar(20) NOT NULL DEFAULT '',
  \`Name\` varchar(100) NOT NULL DEFAULT '',
  \`Phone\` varchar(100) NOT NULL DEFAULT '',
  \`AddDate\` datetime NOT NULL DEFAULT '0000-00-00 00:00:00',
  \`Status\` tinyint(4) NOT NULL DEFAULT 0,
  PRIMARY KEY (\`ID\`),
  UNIQUE KEY \`Login\` (\`Login\`)
) ENGINE=InnoDB AUTO_INCREMENT=4 DEFAULT CHARSET=utf8mb3 COMMENT='users; (not a terminator)';

LOCK TABLES \`Users\` WRITE;
/*!40000 ALTER TABLE \`Users\` DISABLE KEYS */;
INSERT INTO \`Users\` VALUES (1,'Anna','#112233','Anna O\\'Neil','+371 2000',\t'2023-01-02 03:04:05',1),(2,'anna','','Second; Anna','','0000-00-00 00:00:00',0),
(3,'jānis','#ABCDEF','Jānis \\"J\\" Bērziņš\\nline2','',NULL,-1);
/*!40000 ALTER TABLE \`Users\` ENABLE KEYS */;
UNLOCK TABLES;

CREATE TABLE \`Types\` (
  \`ID\` int(11) NOT NULL AUTO_INCREMENT,
  \`Code\` varchar(20) NOT NULL DEFAULT '',
  \`Description\` varchar(200) NOT NULL DEFAULT '',
  \`AddDate\` datetime NOT NULL,
  \`Status\` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (\`ID\`)
);
INSERT INTO \`Types\` (\`ID\`, \`Code\`, \`Description\`, \`AddDate\`, \`Status\`) VALUES (7, 'WORK', 'It''s work', '2023-01-01', 1);
CREATE TABLE \`Data\` (
  \`ID\` int(11) NOT NULL AUTO_INCREMENT,
  \`IDType\` int(11) NOT NULL DEFAULT 0,
  \`Sum\` float NOT NULL DEFAULT 0.00,
  \`Note\` text NOT NULL,
  \`Status\` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (\`ID\`),
  KEY \`Data_Type\` (\`IDType\`)
);
INSERT IGNORE INTO \`data\` VALUES (1,7,12.5,'a\\\\b -- not a comment',1),(2,7,-3e2,'',10);
CREATE TABLE \`noma\` (\`ID\` int(11) NOT NULL, PRIMARY KEY (\`ID\`));
INSERT INTO \`noma\` VALUES (1),(2);
`;

describe('mysqldump reader', () => {
  it('splits statements outside strings and comments', () => {
    const stmts = splitStatements('SELECT \'a;b\'; -- c;\n/* d; */ SELECT "e;"; # f;\nSELECT 1');
    expect(stmts).toEqual(["SELECT 'a;b'", 'SELECT "e;"', 'SELECT 1']);
  });

  it('reads CREATE TABLE column order, multi-row VALUES, escapes and NULL', async () => {
    const reader = dumpReaderFromText(DUMP);
    expect(reader.kind).toBe('mysqldump');
    expect(await reader.tables()).toEqual(['Users', 'Types', 'Data', 'noma']);
    const users = await reader.rows('users');
    expect(users).toHaveLength(3);
    expect(users[0]).toEqual({
      ID: 1,
      Login: 'Anna',
      Color: '#112233',
      Name: "Anna O'Neil",
      Phone: '+371 2000',
      AddDate: '2023-01-02 03:04:05',
      Status: 1,
    });
    expect(users[1].Name).toBe('Second; Anna');
    expect(users[2].Name).toBe('Jānis "J" Bērziņš\nline2');
    expect(users[2].AddDate).toBeNull();
    expect(users[2].Status).toBe(-1);
    expect((await reader.rows('Types'))[0].Description).toBe("It's work");
    const data = await reader.rows('Data');
    expect(data[0]).toEqual({
      ID: 1,
      IDType: 7,
      Sum: 12.5,
      Note: 'a\\b -- not a comment',
      Status: 1,
    });
    expect(data[1].Sum).toBe(-300);
    expect(await reader.rows('missing')).toEqual([]);
  });

  it('feeds the same typed source as the SQLite reader', async () => {
    const src = await loadSource(dumpReaderFromText(DUMP));
    expect(src.users.map((u) => u.login)).toEqual(['Anna', 'anna', 'jānis']);
    expect(src.types[0]).toMatchObject({ id: 7, code: 'WORK', status: 1 });
    expect(src.data.map((d) => [d.id, d.typeId, d.status])).toEqual([
      [1, 7, 1],
      [2, 7, 10],
    ]);
    expect(src.skippedTables).toEqual([{ table: 'noma', rows: 2, reason: 'dead table' }]);
    expect(src.missingTables).toEqual(['Orders', 'Filters', 'data_auditing', 'photo_tagger']);
  });

  it('refuses literals it does not understand instead of guessing', () => {
    expect(() => parseDump('CREATE TABLE `T` (`a` int);\nINSERT INTO `T` VALUES (NOW());')).toThrow(
      /unsupported literal/,
    );
    expect(() => parseDump('INSERT INTO `T` VALUES (1);')).toThrow(/no column list/);
    expect(() =>
      parseDump('CREATE TABLE `T` (`a` int, `b` int);\nINSERT INTO `T` VALUES (1);'),
    ).toThrow(/1 values for 2 columns/);
  });

  it('openSource picks the dump reader for text and refuses a live MariaDB url', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'itcrm-dump-'));
    try {
      const path = join(dir, 'itcrm.sql');
      writeFileSync(path, DUMP);
      const reader = openSource(path);
      expect(reader.kind).toBe('mysqldump');
      expect((await reader.rows('Users')).length).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(() => openSource('mariadb://u:p@localhost/itcrm')).toThrow(SourceError);
  });
});
