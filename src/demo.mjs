import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runRestoreDrill } from './drill.mjs';
import { createSnapshot } from './snapshot.mjs';

function makeAsset(content) {
  const buf = Buffer.from(content, 'utf8');
  return {
    buf,
    bytes: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

/**
 * Generates a synthetic photo-album database + attachments, snapshots it,
 * and (unless fixed=true) drops one referenced photo and leaves one orphan file
 * so visitors immediately see why "integrity_check: ok" is not enough.
 */
export function runDemo({ fixed = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'sqlite-restore-demo-'));
  try {
    const dbPath = join(work, 'album.db');
    const assetsDir = join(work, 'uploads');
    const snapshotDir = join(work, 'backup');
    mkdirSync(join(assetsDir, 'photos'), { recursive: true });

    const files = [
      { id: 'p-01', title: 'Harbor Dawn', rel: 'photos/harbor.jpg', data: makeAsset('SYNTHETIC-JPEG-HARBOR-01') },
      { id: 'p-02', title: 'Night Tram', rel: 'photos/tram.jpg', data: makeAsset('SYNTHETIC-JPEG-TRAM-02') },
      { id: 'p-03', title: 'Studio Portrait', rel: 'photos/portrait.jpg', data: makeAsset('SYNTHETIC-JPEG-PORTRAIT-03') },
      { id: 'p-04', title: 'Mountain Ridge', rel: 'photos/ridge.jpg', data: makeAsset('SYNTHETIC-JPEG-RIDGE-04') },
    ];

    for (const f of files) {
      writeFileSync(join(assetsDir, f.rel), f.data.buf);
    }

    const db = new DatabaseSync(dbPath);
    try {
      db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE albums (id TEXT PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE photos (
          id TEXT PRIMARY KEY,
          album_id TEXT NOT NULL REFERENCES albums(id),
          title TEXT NOT NULL,
          file_path TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL
        );
        INSERT INTO albums (id, name) VALUES ('a-1', 'Autumn Trip');
      `);
      const insert = db.prepare(
        'INSERT INTO photos (id, album_id, title, file_path, bytes, sha256) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const f of files) {
        insert.run(f.id, 'a-1', f.title, f.rel, f.data.bytes, f.data.sha256);
      }
    } finally {
      db.close();
    }

    createSnapshot({ dbPath, outDir: snapshotDir, assetsDir });

    if (!fixed) {
      // Simulate the classic self-hosted failure: the DB backup opens cleanly,
      // while one photo was skipped by sync and a stray temp file was left behind.
      unlinkSync(join(snapshotDir, 'assets', 'photos', 'portrait.jpg'));
      writeFileSync(join(snapshotDir, 'assets', 'photos', 'orphan-temp.bin'), 'STRAY-FILE');
    }

    const report = runRestoreDrill({
      backupPath: snapshotDir,
      assetChecks: [
        {
          name: 'photos',
          query: 'SELECT id, file_path AS path, bytes, sha256 FROM photos',
          idColumn: 'id',
          pathColumn: 'path',
          bytesColumn: 'bytes',
          sha256Column: 'sha256',
        },
      ],
      assertions: [
        { name: 'at least 4 photos', query: 'SELECT COUNT(*) AS count FROM photos', minValue: 4 },
      ],
      checkOrphans: true,
    });

    return {
      mode: fixed ? 'fixed' : 'broken-sample',
      report,
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
