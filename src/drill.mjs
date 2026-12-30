import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { listFilesRecursive, sha256File } from './snapshot.mjs';

const FORBIDDEN_SQL = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|ATTACH|DETACH|VACUUM|REINDEX|CREATE|REPLACE|PRAGMA|BEGIN|COMMIT|ROLLBACK)\b/i;

export function validateReadOnlyQuery(sql) {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new Error('Query must be a non-empty SQL string.');
  }
  const stripped = sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
  const withoutTrailingSemi = stripped.endsWith(';') ? stripped.slice(0, -1).trim() : stripped;
  if (withoutTrailingSemi.includes(';')) {
    throw new Error(`Multi-statement SQL is not allowed: ${sql}`);
  }
  if (!/^(SELECT|WITH)\b/i.test(withoutTrailingSemi)) {
    throw new Error(`Only SELECT/WITH read-only queries are allowed: ${sql}`);
  }
  if (FORBIDDEN_SQL.test(withoutTrailingSemi)) {
    throw new Error(`Mutating or administrative SQL keyword rejected: ${sql}`);
  }
  return withoutTrailingSemi;
}

export function resolveConfinedPath(assetsRoot, rawPath) {
  if (typeof rawPath !== 'string' || rawPath.trim() === '') {
    return { ok: false, reason: 'empty_path', normalized: '' };
  }
  if (rawPath.includes('\0')) {
    return { ok: false, reason: 'nul_byte', normalized: rawPath };
  }
  const posixLike = rawPath.replaceAll('\\', '/');
  if (isAbsolute(rawPath) || /^[A-Za-z]:/.test(rawPath) || posixLike.startsWith('/')) {
    return { ok: false, reason: 'absolute_path', normalized: posixLike };
  }
  const norm = normalize(posixLike).replaceAll('\\', '/');
  if (norm === '..' || norm.startsWith('../') || norm.includes('/../')) {
    return { ok: false, reason: 'parent_traversal', normalized: norm };
  }

  const rootResolved = resolve(assetsRoot);
  const candidate = resolve(rootResolved, norm);
  const relCheck = relative(rootResolved, candidate);
  if (relCheck === '..' || relCheck.startsWith(`..${sep}`) || isAbsolute(relCheck)) {
    return { ok: false, reason: 'root_escape', normalized: norm };
  }

  if (!existsSync(rootResolved)) {
    return { ok: true, exists: false, fullPath: candidate, normalized: relCheck.split(sep).join('/') };
  }

  const rootReal = realpathSync(rootResolved);
  const candidateExists = existsSync(candidate);
  if (!candidateExists) {
    try {
      if (lstatSync(candidate).isSymbolicLink()) {
        return { ok: false, reason: 'dangling_symlink', normalized: norm };
      }
    } catch {
      // Leaf does not exist at all; continue checking ancestors.
    }
  }
  let existingAncestor = candidate;
  const missingParts = [];
  while (!existsSync(existingAncestor)) {
    missingParts.unshift(basename(existingAncestor));
    const parent = dirname(existingAncestor);
    if (parent === existingAncestor) break;
    existingAncestor = parent;
  }

  let existingReal;
  try {
    existingReal = realpathSync(existingAncestor);
  } catch {
    return { ok: false, reason: 'dangling_symlink', normalized: norm };
  }
  const ancestorRel = relative(rootReal, existingReal);
  if (ancestorRel === '..' || ancestorRel.startsWith(`..${sep}`) || isAbsolute(ancestorRel)) {
    return { ok: false, reason: 'symlink_escape', normalized: norm };
  }

  const fullPath = resolve(existingReal, ...missingParts);
  const fullRel = relative(rootReal, fullPath);
  if (fullRel === '..' || fullRel.startsWith(`..${sep}`) || isAbsolute(fullRel)) {
    return { ok: false, reason: 'root_escape', normalized: norm };
  }

  return {
    ok: true,
    exists: candidateExists,
    fullPath,
    normalized: relCheck.split(sep).join('/'),
  };
}

function resolveBackupInputs(backupPath, assetsOverride) {
  const abs = resolve(backupPath);
  if (!existsSync(abs)) throw new Error(`Backup path not found: ${abs}`);
  const stats = statSync(abs);

  if (stats.isDirectory()) {
    const manifestPath = join(abs, 'manifest.json');
    let manifest = null;
    if (existsSync(manifestPath)) {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    }
    let dbFile = null;
    if (manifest?.database?.file) {
      const resolvedDb = resolveConfinedPath(abs, manifest.database.file);
      if (!resolvedDb.ok || !resolvedDb.exists) {
        throw new Error(`Unsafe or missing manifest database path: ${manifest.database.file}`);
      }
      dbFile = resolvedDb.fullPath;
    }
    if (!dbFile || !existsSync(dbFile)) {
      const candidate = ['backup.db', 'app.db', 'data.db', 'database.sqlite', 'backup.sqlite']
        .map((name) => join(abs, name))
        .find((p) => existsSync(p));
      if (!candidate) {
        const anyDb = listFilesRecursive(abs).find((entry) => /\.(db|sqlite|sqlite3)$/i.test(entry.rel));
        dbFile = anyDb ? anyDb.fullPath : null;
      } else {
        dbFile = candidate;
      }
    }
    if (!dbFile || !existsSync(dbFile)) {
      throw new Error(`No SQLite database found inside backup directory: ${abs}`);
    }
    let assetsRoot;
    if (assetsOverride) {
      assetsRoot = resolve(assetsOverride);
    } else if (manifest?.assetsDir) {
      const resolvedAssets = resolveConfinedPath(abs, manifest.assetsDir);
      if (!resolvedAssets.ok || !resolvedAssets.exists) {
        throw new Error(`Unsafe or missing manifest assets directory: ${manifest.assetsDir}`);
      }
      assetsRoot = resolvedAssets.fullPath;
    } else {
      assetsRoot = existsSync(join(abs, 'assets')) ? join(abs, 'assets') : null;
    }
    return { sourceDb: dbFile, assetsRoot, manifest, manifestPath: manifest ? manifestPath : null };
  }

  return {
    sourceDb: abs,
    assetsRoot: assetsOverride ? resolve(assetsOverride) : null,
    manifest: null,
    manifestPath: null,
  };
}

export function runRestoreDrill(options) {
  const started = performance.now();
  const {
    backupPath,
    assetsDir = null,
    assetChecks = [],
    assertions = [],
    checkOrphans = false,
    strictOrphans = false,
    keepTemp = false,
    restoreTo = null,
  } = options;

  const { sourceDb, assetsRoot, manifest } = resolveBackupInputs(backupPath, assetsDir);
  const tempDir = mkdtempSync(join(tmpdir(), 'sqlite-restore-drill-'));
  const tempDbPath = join(tempDir, 'restored.db');

  const manifestMismatches = [];
  let dbIntegrity = { ok: false, details: [] };
  let foreignKeyErrors = [];
  const assetResults = {
    checked: 0,
    ok: 0,
    missing: [],
    escaped: [],
    hashMismatch: [],
    sizeMismatch: [],
    orphans: [],
  };
  const assertionResults = [];
  const referencedPaths = new Set();
  const manifestAssetMap = new Map(
    (manifest?.assets ?? []).map((item) => [item.path, item]),
  );

  let db = null;
  let restoredTo = null;
  try {
    copyFileSync(sourceDb, tempDbPath);
    for (const suffix of ['-wal', '-shm']) {
      if (existsSync(`${sourceDb}${suffix}`)) {
        copyFileSync(`${sourceDb}${suffix}`, `${tempDbPath}${suffix}`);
      }
    }

    if (manifest?.database?.sha256) {
      const actualHash = sha256File(tempDbPath);
      if (actualHash !== manifest.database.sha256) {
        manifestMismatches.push({
          target: manifest.database.file ?? 'database',
          expected: manifest.database.sha256,
          actual: actualHash,
        });
      }
    }

    if (manifest?.assets?.length && assetsRoot && existsSync(assetsRoot)) {
      for (const entry of manifest.assets) {
        const resolved = resolveConfinedPath(assetsRoot, entry.path);
        if (!resolved.ok) {
          manifestMismatches.push({ target: entry.path, reason: resolved.reason });
          continue;
        }
        if (!resolved.exists) {
          manifestMismatches.push({ target: entry.path, reason: 'missing_manifest_asset' });
          continue;
        }
        const actualHash = sha256File(resolved.fullPath);
        if (entry.sha256 && actualHash !== entry.sha256) {
          manifestMismatches.push({
            target: entry.path,
            reason: 'sha256_mismatch',
            expected: entry.sha256,
            actual: actualHash,
          });
        }
      }
    }

    try {
      // Open the isolated temp copy read-write first so SQLite cleanly replays copied -wal/-shm frames.
      db = new DatabaseSync(tempDbPath);
      const integrityRows = db.prepare('PRAGMA integrity_check').all();
      const details = integrityRows.map((row) => String(Object.values(row)[0]));
      dbIntegrity = {
        ok: details.length === 1 && details[0].toLowerCase() === 'ok',
        details,
      };
      foreignKeyErrors = db.prepare('PRAGMA foreign_key_check').all();
      // Lock the connection read-only before running any user-supplied queries.
      db.exec('PRAGMA query_only = ON;');
    } catch (error) {
      dbIntegrity = {
        ok: false,
        details: [error instanceof Error ? error.message : String(error)],
      };
    }

    if (db && dbIntegrity.ok) {
      for (const check of assetChecks) {
        const sql = validateReadOnlyQuery(check.query);
        const pathCol = check.pathColumn ?? 'path';
        const idCol = check.idColumn ?? 'id';
        const shaCol = check.sha256Column ?? null;
        const bytesCol = check.bytesColumn ?? null;
        const rows = db.prepare(sql).all();

        for (const row of rows) {
          assetResults.checked += 1;
          const rawPath = row[pathCol];
          const recordId = row[idCol] ?? null;

          if (!assetsRoot) {
            assetResults.missing.push({
              check: check.name ?? 'assets',
              id: recordId,
              path: String(rawPath ?? ''),
              reason: 'no_assets_dir',
            });
            continue;
          }

          const resolved = resolveConfinedPath(assetsRoot, rawPath);
          if (!resolved.ok) {
            assetResults.escaped.push({
              check: check.name ?? 'assets',
              id: recordId,
              path: String(rawPath ?? ''),
              reason: resolved.reason,
            });
            continue;
          }

          referencedPaths.add(resolved.normalized);
          if (!resolved.exists) {
            assetResults.missing.push({
              check: check.name ?? 'assets',
              id: recordId,
              path: resolved.normalized,
              reason: 'file_not_found',
            });
            continue;
          }

          const fileStat = statSync(resolved.fullPath);
          if (!fileStat.isFile()) {
            assetResults.missing.push({
              check: check.name ?? 'assets',
              id: recordId,
              path: resolved.normalized,
              reason: 'not_a_regular_file',
            });
            continue;
          }

          let failed = false;
          if (bytesCol && row[bytesCol] != null && Number(row[bytesCol]) !== fileStat.size) {
            assetResults.sizeMismatch.push({
              check: check.name ?? 'assets',
              id: recordId,
              path: resolved.normalized,
              expected: Number(row[bytesCol]),
              actual: fileStat.size,
            });
            failed = true;
          }

          const expectedHash = shaCol && row[shaCol]
            ? String(row[shaCol]).toLowerCase()
            : manifestAssetMap.get(resolved.normalized)?.sha256 ?? null;
          if (expectedHash) {
            const actualHash = sha256File(resolved.fullPath);
            if (actualHash !== expectedHash) {
              assetResults.hashMismatch.push({
                check: check.name ?? 'assets',
                id: recordId,
                path: resolved.normalized,
                expected: expectedHash,
                actual: actualHash,
              });
              failed = true;
            }
          }

          if (!failed) assetResults.ok += 1;
        }
      }

      if (checkOrphans && assetsRoot && existsSync(assetsRoot)) {
        for (const entry of listFilesRecursive(assetsRoot)) {
          if (!referencedPaths.has(entry.rel)) {
            assetResults.orphans.push(entry.rel);
          }
        }
      }

      for (const assertion of assertions) {
        const sql = validateReadOnlyQuery(assertion.query);
        const rows = db.prepare(sql).all();
        const firstValue = rows.length ? Object.values(rows[0])[0] : null;
        let passed = true;
        let reason = 'ok';
        if (assertion.equals !== undefined && firstValue !== assertion.equals) {
          passed = false;
          reason = `expected ${JSON.stringify(assertion.equals)}, got ${JSON.stringify(firstValue)}`;
        }
        if (assertion.minValue !== undefined && Number(firstValue) < Number(assertion.minValue)) {
          passed = false;
          reason = `expected >= ${assertion.minValue}, got ${firstValue}`;
        }
        if (assertion.minRows !== undefined && rows.length < Number(assertion.minRows)) {
          passed = false;
          reason = `expected >= ${assertion.minRows} rows, got ${rows.length}`;
        }
        assertionResults.push({
          name: assertion.name ?? sql,
          query: sql,
          passed,
          actual: assertion.minRows !== undefined ? rows.length : firstValue,
          reason,
        });
      }
    }
  } finally {
    try {
      db?.close();
    } catch {
      // Ignore close failure if open failed on corrupted file.
    }
    if (!keepTemp) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }

  const assetsFailed =
    assetResults.missing.length > 0 ||
    assetResults.escaped.length > 0 ||
    assetResults.hashMismatch.length > 0 ||
    assetResults.sizeMismatch.length > 0 ||
    (strictOrphans && assetResults.orphans.length > 0);
  const assertionsFailed = assertionResults.some((item) => !item.passed);

  const ok =
    dbIntegrity.ok &&
    foreignKeyErrors.length === 0 &&
    manifestMismatches.length === 0 &&
    !assetsFailed &&
    !assertionsFailed;

  if (ok && restoreTo) {
    const destDir = resolve(restoreTo);
    if (existsSync(destDir) && readdirSync(destDir).length > 0) {
      throw new Error(`Refusing to restore into non-empty directory: ${destDir}`);
    }
    mkdirSync(destDir, { recursive: true });
    const rawDatabaseFile = manifest?.database?.file ?? 'restored.db';
    const databaseFile = basename(rawDatabaseFile);
    if (databaseFile !== rawDatabaseFile || databaseFile === '.' || databaseFile === '..') {
      throw new Error(`Restore database name must be a basename: ${rawDatabaseFile}`);
    }
    copyFileSync(sourceDb, join(destDir, databaseFile));
    for (const suffix of ['-wal', '-shm']) {
      if (existsSync(`${sourceDb}${suffix}`)) {
        copyFileSync(`${sourceDb}${suffix}`, join(destDir, `${databaseFile}${suffix}`));
      }
    }
    if (assetsRoot && existsSync(assetsRoot)) {
      const destAssets = join(destDir, 'assets');
      mkdirSync(destAssets, { recursive: true });
      for (const entry of listFilesRecursive(assetsRoot)) {
        if (entry.isSymlink) continue;
        const target = join(destAssets, ...entry.rel.split('/'));
        mkdirSync(resolve(target, '..'), { recursive: true });
        copyFileSync(entry.fullPath, target);
      }
    }
    restoredTo = destDir;
  }

  return {
    ok,
    durationMs: Math.round(performance.now() - started),
    backupPath: resolve(backupPath),
    assetsRoot: assetsRoot ? resolve(assetsRoot) : null,
    tempDir: keepTemp ? tempDir : null,
    restoredTo,
    dbIntegrity,
    foreignKeyErrors,
    manifestMismatches,
    assets: assetResults,
    assertions: assertionResults,
  };
}
