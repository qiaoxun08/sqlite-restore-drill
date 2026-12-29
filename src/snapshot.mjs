import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(readFileSync(filePath));
  return hash.digest('hex');
}

export function listFilesRecursive(rootDir, currentDir = rootDir, out = []) {
  if (!existsSync(currentDir)) return out;
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      listFilesRecursive(rootDir, fullPath, out);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      const rel = relative(rootDir, fullPath).split(sep).join('/');
      out.push({ rel, fullPath, isSymlink: entry.isSymbolicLink() });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

function escapeSqlString(value) {
  if (value.includes('\0')) throw new Error('Snapshot path must not contain NUL bytes.');
  return value.replaceAll("'", "''");
}

/**
 * Creates a WAL-safe online snapshot of a SQLite database using VACUUM INTO,
 * optionally copies an assets directory, and emits manifest.json with SHA-256 digests.
 */
export function createSnapshot({ dbPath, outDir, assetsDir = null, now = new Date() }) {
  const sourceDb = resolve(dbPath);
  if (!existsSync(sourceDb)) throw new Error(`Database not found: ${sourceDb}`);

  const targetDir = resolve(outDir);
  mkdirSync(targetDir, { recursive: true });

  const dbFileName = basename(sourceDb);
  const targetDb = join(targetDir, dbFileName);
  if (existsSync(targetDb)) rmSync(targetDb, { force: true });

  const db = new DatabaseSync(sourceDb, { readOnly: true });
  try {
    db.exec(`VACUUM INTO '${escapeSqlString(targetDb)}'`);
  } finally {
    db.close();
  }

  const dbStats = statSync(targetDb);
  const dbSha256 = sha256File(targetDb);

  const assets = [];
  let assetsOutDir = null;
  if (assetsDir) {
    const sourceAssets = resolve(assetsDir);
    if (!existsSync(sourceAssets)) throw new Error(`Assets directory not found: ${sourceAssets}`);
    assetsOutDir = join(targetDir, 'assets');
    mkdirSync(assetsOutDir, { recursive: true });
    for (const entry of listFilesRecursive(sourceAssets)) {
      if (entry.isSymlink) continue;
      const destPath = join(assetsOutDir, ...entry.rel.split('/'));
      mkdirSync(resolve(destPath, '..'), { recursive: true });
      copyFileSync(entry.fullPath, destPath);
      const stats = statSync(destPath);
      assets.push({
        path: entry.rel,
        bytes: stats.size,
        sha256: sha256File(destPath),
      });
    }
  }

  const manifest = {
    version: 1,
    createdAt: now.toISOString(),
    database: {
      file: dbFileName,
      bytes: dbStats.size,
      sha256: dbSha256,
    },
    assetsDir: assetsOutDir ? 'assets' : null,
    assets,
  };

  const manifestPath = join(targetDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  return {
    outDir: targetDir,
    dbPath: targetDb,
    assetsDir: assetsOutDir,
    manifestPath,
    manifest,
  };
}
