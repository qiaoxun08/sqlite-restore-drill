import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { resolveConfinedPath, runRestoreDrill, validateReadOnlyQuery } from '../src/drill.mjs';
import { createSnapshot } from '../src/snapshot.mjs';

const BIN = resolve(import.meta.dirname, '..', 'bin', 'sqlite-restore-drill.mjs');

function makeFixture(prefix = 'srd-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const dbPath = join(dir, 'app.db');
  const assetsDir = join(dir, 'uploads');
  const snapDir = join(dir, 'snapshot');
  mkdirSync(join(assetsDir, 'img'), { recursive: true });

  const photoBuf = Buffer.from('SYNTHETIC-PHOTO-BYTES-ALPHA');
  const photoHash = createHash('sha256').update(photoBuf).digest('hex');
  writeFileSync(join(assetsDir, 'img', 'a.jpg'), photoBuf);

  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE albums (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE photos (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL REFERENCES albums(id),
      path TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL
    );
    INSERT INTO albums (id, name) VALUES ('alb1', 'Test Album');
  `);
  db.prepare('INSERT INTO photos (id, album_id, path, bytes, sha256) VALUES (?, ?, ?, ?, ?)')
    .run('p1', 'alb1', 'img/a.jpg', photoBuf.length, photoHash);

  return { dir, db, dbPath, assetsDir, snapDir, photoBuf, photoHash };
}

test('WAL-safe snapshot and intact restore drill pass with exit 0 semantics', () => {
  const fx = makeFixture();
  try {
    createSnapshot({ dbPath: fx.dbPath, outDir: fx.snapDir, assetsDir: fx.assetsDir });
    // Mutate live DB after snapshot — snapshot must remain internally consistent.
    fx.db.exec("DELETE FROM photos WHERE id = 'p1'");
    fx.db.close();

    const report = runRestoreDrill({
      backupPath: fx.snapDir,
      assetChecks: [
        {
          name: 'photos',
          query: 'SELECT id, path, bytes, sha256 FROM photos',
          idColumn: 'id',
          pathColumn: 'path',
          bytesColumn: 'bytes',
          sha256Column: 'sha256',
        },
      ],
      assertions: [{ name: 'one photo', query: 'SELECT COUNT(*) AS c FROM photos', equals: 1 }],
      checkOrphans: true,
    });

    assert.equal(report.ok, true);
    assert.equal(report.dbIntegrity.ok, true);
    assert.equal(report.foreignKeyErrors.length, 0);
    assert.equal(report.manifestMismatches.length, 0);
    assert.equal(report.assets.ok, 1);
    assert.equal(report.assets.missing.length, 0);
    assert.equal(report.assets.orphans.length, 0);
    assert.equal(report.assertions[0].passed, true);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('missing referenced asset fails drill even though DB integrity is ok', () => {
  const fx = makeFixture();
  try {
    fx.db.close();
    createSnapshot({ dbPath: fx.dbPath, outDir: fx.snapDir, assetsDir: fx.assetsDir });
    unlinkSync(join(fx.snapDir, 'assets', 'img', 'a.jpg'));

    const report = runRestoreDrill({
      backupPath: fx.snapDir,
      assetChecks: [{ name: 'photos', query: 'SELECT id, path FROM photos' }],
    });

    assert.equal(report.dbIntegrity.ok, true);
    assert.equal(report.ok, false);
    assert.equal(report.assets.missing.length, 1);
    assert.equal(report.assets.missing[0].path, 'img/a.jpg');
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('SHA-256 tamper is detected on snapshot manifest and DB reference', () => {
  const fx = makeFixture();
  try {
    fx.db.close();
    createSnapshot({ dbPath: fx.dbPath, outDir: fx.snapDir, assetsDir: fx.assetsDir });
    writeFileSync(join(fx.snapDir, 'assets', 'img', 'a.jpg'), 'TAMPERED-CONTENT-BYTES-XXXX');

    const report = runRestoreDrill({
      backupPath: fx.snapDir,
      assetChecks: [{ name: 'photos', query: 'SELECT id, path, sha256 FROM photos', sha256Column: 'sha256' }],
    });

    assert.equal(report.ok, false);
    assert.equal(report.manifestMismatches.length, 1);
    assert.equal(report.assets.hashMismatch.length, 1);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('path traversal and symlink escapes are blocked by resolveConfinedPath', () => {
  const fx = makeFixture();
  try {
    const outsideFile = join(fx.dir, 'secret.txt');
    writeFileSync(outsideFile, 'do-not-read');
    symlinkSync(outsideFile, join(fx.assetsDir, 'link.txt'));

    assert.equal(resolveConfinedPath(fx.assetsDir, '../secret.txt').ok, false);
    assert.equal(resolveConfinedPath(fx.assetsDir, '/etc/passwd').ok, false);
    assert.equal(resolveConfinedPath(fx.assetsDir, 'C:\\secret.txt').ok, false);
    assert.equal(resolveConfinedPath(fx.assetsDir, 'link.txt').ok, false);

    fx.db.prepare('INSERT INTO photos (id, album_id, path, bytes, sha256) VALUES (?, ?, ?, ?, ?)')
      .run('p2', 'alb1', '../secret.txt', 11, '0'.repeat(64));
    fx.db.close();

    const report = runRestoreDrill({
      backupPath: fx.dbPath,
      assetsDir: fx.assetsDir,
      assetChecks: [{ name: 'photos', query: 'SELECT id, path FROM photos' }],
    });

    assert.equal(report.ok, false);
    assert.equal(report.assets.escaped.length, 1);
    assert.equal(report.assets.escaped[0].reason, 'parent_traversal');
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('corrupted database fails integrity check cleanly', () => {
  const dir = mkdtempSync(join(tmpdir(), 'srd-corrupt-'));
  try {
    const corrupt = join(dir, 'corrupt.db');
    writeFileSync(corrupt, Buffer.from('not-a-valid-sqlite-database-file-at-all'));
    const report = runRestoreDrill({ backupPath: corrupt });
    assert.equal(report.ok, false);
    assert.equal(report.dbIntegrity.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('foreign key violations fail restore drill', () => {
  const dir = mkdtempSync(join(tmpdir(), 'srd-fk-'));
  try {
    const dbPath = join(dir, 'fk.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE parents (id TEXT PRIMARY KEY);
      CREATE TABLE children (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES parents(id));
      INSERT INTO children (id, parent_id) VALUES ('c1', 'missing-parent');
    `);
    db.close();

    const report = runRestoreDrill({ backupPath: dbPath });
    assert.equal(report.dbIntegrity.ok, true);
    assert.equal(report.foreignKeyErrors.length, 1);
    assert.equal(report.ok, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mutating and multi-statement SQL queries are rejected', () => {
  assert.throws(() => validateReadOnlyQuery('DELETE FROM photos'));
  assert.throws(() => validateReadOnlyQuery('SELECT * FROM photos; DROP TABLE photos'));
  assert.throws(() => validateReadOnlyQuery('PRAGMA writable_schema = ON'));
  assert.equal(validateReadOnlyQuery('SELECT id, path FROM photos;'), 'SELECT id, path FROM photos');
});

test('orphan detection warns by default and fails with strictOrphans', () => {
  const fx = makeFixture();
  try {
    fx.db.close();
    writeFileSync(join(fx.assetsDir, 'img', 'stray.bin'), 'orphan');
    createSnapshot({ dbPath: fx.dbPath, outDir: fx.snapDir, assetsDir: fx.assetsDir });

    const soft = runRestoreDrill({
      backupPath: fx.snapDir,
      assetChecks: [{ name: 'photos', query: 'SELECT id, path FROM photos' }],
      checkOrphans: true,
      strictOrphans: false,
    });
    assert.equal(soft.ok, true);
    assert.deepEqual(soft.assets.orphans, ['img/stray.bin']);

    const strict = runRestoreDrill({
      backupPath: fx.snapDir,
      assetChecks: [{ name: 'photos', query: 'SELECT id, path FROM photos' }],
      checkOrphans: true,
      strictOrphans: true,
    });
    assert.equal(strict.ok, false);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('CLI demo exits 1 on missing photo and demo --fixed exits 0 with valid JSON', () => {
  const broken = spawnSync(process.execPath, [BIN, 'demo', '--json'], { encoding: 'utf8' });
  assert.equal(broken.status, 1);
  const brokenJson = JSON.parse(broken.stdout);
  assert.equal(brokenJson.ok, false);
  assert.equal(brokenJson.dbIntegrity.ok, true);
  assert.equal(brokenJson.assets.missing.length, 1);
  assert.equal(brokenJson.assets.missing[0].path, 'photos/portrait.jpg');
  assert.deepEqual(brokenJson.assets.orphans, ['photos/orphan-temp.bin']);

  const fixed = execFileSync(process.execPath, [BIN, 'demo', '--fixed', '--json'], { encoding: 'utf8' });
  const fixedJson = JSON.parse(fixed);
  assert.equal(fixedJson.ok, true);
  assert.equal(fixedJson.assets.ok, 4);
  assert.equal(fixedJson.assets.missing.length, 0);
});

test('raw WAL copy recovers uncheckpointed rows living only in -wal', () => {
  const fx = makeFixture('srd-wal-');
  try {
    fx.db.exec('PRAGMA wal_autocheckpoint = 0;');
    const secondBuf = Buffer.from('SYNTHETIC-PHOTO-BYTES-WAL-ONLY');
    const secondHash = createHash('sha256').update(secondBuf).digest('hex');
    writeFileSync(join(fx.assetsDir, 'img', 'b.jpg'), secondBuf);
    fx.db.prepare('INSERT INTO photos (id, album_id, path, bytes, sha256) VALUES (?, ?, ?, ?, ?)')
      .run('p2', 'alb1', 'img/b.jpg', secondBuf.length, secondHash);

    const rawBackupDir = join(fx.dir, 'raw-wal-backup');
    mkdirSync(rawBackupDir, { recursive: true });
    const rawDb = join(rawBackupDir, 'app.db');
    copyFileSync(fx.dbPath, rawDb);
    for (const suffix of ['-wal', '-shm']) {
      if (suffix === '-wal' || readFileSync(`${fx.dbPath}${suffix}`).length > 0) {
        copyFileSync(`${fx.dbPath}${suffix}`, `${rawDb}${suffix}`);
      }
    }

    const report = runRestoreDrill({
      backupPath: rawDb,
      assetsDir: fx.assetsDir,
      assetChecks: [
        {
          name: 'photos',
          query: 'SELECT id, path, bytes, sha256 FROM photos',
          idColumn: 'id',
          pathColumn: 'path',
          bytesColumn: 'bytes',
          sha256Column: 'sha256',
        },
      ],
      assertions: [{ name: 'both rows recovered from WAL', query: 'SELECT COUNT(*) AS c FROM photos', equals: 2 }],
    });
    assert.equal(report.ok, true);
    assert.equal(report.assets.ok, 2);
    assert.equal(report.assertions[0].passed, true);
  } finally {
    fx.db.close();
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('--report-md writes Markdown summary and --restore-to exports only verified backups', () => {
  const fx = makeFixture('srd-restore-');
  try {
    fx.db.close();
    createSnapshot({ dbPath: fx.dbPath, outDir: fx.snapDir, assetsDir: fx.assetsDir });
    const mdPath = join(fx.dir, 'report.md');
    const restoreDir = join(fx.dir, 'restored');

    execFileSync(process.execPath, [
      BIN,
      'drill',
      '--backup', fx.snapDir,
      '--asset-query', 'SELECT id, path FROM photos',
      '--restore-to', restoreDir,
      '--report-md', mdPath,
    ]);

    const md = readFileSync(mdPath, 'utf8');
    assert.match(md, /## PASS · sqlite-restore-drill/);
    assert.equal(readFileSync(join(restoreDir, 'assets', 'img', 'a.jpg')).equals(fx.photoBuf), true);

    // Refuses to restore into a non-empty directory.
    const bad = spawnSync(process.execPath, [BIN, 'drill', '--backup', fx.snapDir, '--restore-to', restoreDir], {
      encoding: 'utf8',
    });
    assert.equal(bad.status, 2);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('confined paths reject symlinked parent directories even when the leaf is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'srd-symlink-parent-'));
  try {
    const root = join(dir, 'root');
    const outside = join(dir, 'outside');
    mkdirSync(root, { recursive: true });
    mkdirSync(outside, { recursive: true });
    symlinkSync(outside, join(root, 'linked'));

    const resolved = resolveConfinedPath(root, 'linked/new-file.txt');
    assert.equal(resolved.ok, false);
    assert.equal(resolved.reason, 'symlink_escape');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('confined paths reject dangling symlinks', () => {
  const dir = mkdtempSync(join(tmpdir(), 'srd-dangling-symlink-'));
  try {
    const root = join(dir, 'root');
    const outside = join(dir, 'outside');
    mkdirSync(root, { recursive: true });
    mkdirSync(outside, { recursive: true });
    symlinkSync(join(outside, 'missing.jpg'), join(root, 'dangling.jpg'));

    const resolved = resolveConfinedPath(root, 'dangling.jpg');
    assert.equal(resolved.ok, false);
    assert.equal(resolved.reason, 'dangling_symlink');

    const missing = resolveConfinedPath(root, 'nested/new-file.txt');
    assert.equal(missing.ok, true);
    assert.equal(missing.exists, false);
    assert.ok(missing.fullPath.endsWith(join('nested', 'new-file.txt')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('restore rejects traversal in manifest database paths and non-basename output names', () => {
  const fx = makeFixture('srd-manifest-path-');
  try {
    fx.db.close();
    createSnapshot({ dbPath: fx.dbPath, outDir: fx.snapDir, assetsDir: fx.assetsDir });
    const manifestPath = join(fx.snapDir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

    manifest.database.file = '../escape.db';
    writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.throws(
      () => runRestoreDrill({ backupPath: fx.snapDir, restoreTo: join(fx.dir, 'escaped') }),
      /Unsafe or missing manifest database path/,
    );

    manifest.database.file = 'nested/../restored-source.db';
    writeFileSync(manifestPath, JSON.stringify(manifest));
    copyFileSync(join(fx.snapDir, 'app.db'), join(fx.snapDir, 'restored-source.db'));
    assert.throws(
      () => runRestoreDrill({ backupPath: fx.snapDir, restoreTo: join(fx.dir, 'restored') }),
      /must be a basename/,
    );
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});
