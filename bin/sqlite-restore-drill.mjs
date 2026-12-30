#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { formatMarkdownReport, formatReport } from '../src/format.mjs';

const VERSION = '0.1.1';
const USAGE = `sqlite-restore-drill v${VERSION}
Verify SQLite backups and linked local attachments in an isolated temp directory.

Usage:
  sqlite-restore-drill demo [--fixed] [--report-md <file>] [--json]
  sqlite-restore-drill init [--out restore-drill.json]
  sqlite-restore-drill snapshot --db <file> --out <dir> [--assets <dir>] [--json]
  sqlite-restore-drill drill --backup <db-or-dir> [--assets <dir>] [--config <json>]
                             [--asset-query <sql>] [--assert <sql>=<min>]
                             [--check-orphans] [--strict-orphans] [--keep-temp]
                             [--restore-to <empty-dir>] [--report-md <file>] [--json]
`;

function parseArgs(argv) {
  const command = argv[0];
  const flags = {};
  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true;
    } else if (flags[key] === undefined) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
      i += 1;
    }
  }
  return { command, flags };
}

function asArray(value) {
  if (value === undefined || value === true) return [];
  return Array.isArray(value) ? value : [value];
}

function parseAssertions(items) {
  return items.map((raw) => {
    const idx = raw.lastIndexOf('=');
    if (idx === -1) throw new Error(`Invalid --assert format (expected <sql>=<min>): ${raw}`);
    const query = raw.slice(0, idx).trim();
    const minValue = Number(raw.slice(idx + 1).trim());
    if (!Number.isFinite(minValue)) throw new Error(`Invalid numeric minimum in --assert: ${raw}`);
    return { name: query, query, minValue };
  });
}

function writeMdReport(filePath, report, title) {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, formatMarkdownReport(report, { title }), 'utf8');
}

async function ensureSqlite() {
  try {
    await import('node:sqlite');
  } catch {
    console.error(`sqlite-restore-drill requires Node.js >=22.13.0 for built-in node:sqlite (current: ${process.version}).`);
    console.error('Upgrade Node or run: nvm use 22');
    process.exit(2);
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return;
  }
  if (args.includes('--version') || args.includes('-v')) {
    console.log(VERSION);
    return;
  }

  const { command, flags } = parseArgs(args);

  if (command === 'demo') {
    await ensureSqlite();
    const { runDemo } = await import('../src/demo.mjs');
    const { mode, report } = runDemo({ fixed: Boolean(flags.fixed) });
    if (typeof flags['report-md'] === 'string') {
      writeMdReport(flags['report-md'], report, `demo (${mode})`);
    }
    if (flags.json) {
      console.log(JSON.stringify({ mode, ...report }, null, 2));
    } else {
      console.log(formatReport(report, { title: `demo (${mode})` }));
    }
    if (!report.ok) process.exitCode = 1;
    return;
  }

  if (command === 'init') {
    const outPath = resolve(typeof flags.out === 'string' ? flags.out : 'restore-drill.json');
    if (existsSync(outPath)) {
      throw new Error(`Refusing to overwrite existing file: ${outPath}`);
    }
    const template = {
      assetChecks: [
        {
          name: 'uploads',
          query: 'SELECT id, file_path AS path, bytes, sha256 FROM photos',
          idColumn: 'id',
          pathColumn: 'path',
          bytesColumn: 'bytes',
          sha256Column: 'sha256',
        },
      ],
      assertions: [
        {
          name: 'photos count >= 1',
          query: 'SELECT COUNT(*) AS count FROM photos',
          minValue: 1,
        },
      ],
      checkOrphans: true,
      strictOrphans: false,
    };
    writeFileSync(outPath, JSON.stringify(template, null, 2) + '\n', 'utf8');
    console.log(`Created ${outPath}`);
    return;
  }

  if (command === 'snapshot') {
    await ensureSqlite();
    const { createSnapshot } = await import('../src/snapshot.mjs');
    if (typeof flags.db !== 'string' || typeof flags.out !== 'string') {
      throw new Error('snapshot requires --db <file> and --out <dir>.');
    }
    const result = createSnapshot({
      dbPath: flags.db,
      outDir: flags.out,
      assetsDir: typeof flags.assets === 'string' ? flags.assets : null,
    });
    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`Snapshot created: ${result.outDir}`);
      console.log(`  DB      : ${result.manifest.database.file} (${result.manifest.database.bytes} bytes)`);
      console.log(`  SHA-256 : ${result.manifest.database.sha256}`);
      console.log(`  Assets  : ${result.manifest.assets.length} files`);
      console.log(`  Manifest: ${result.manifestPath}`);
    }
    return;
  }

  if (command === 'drill') {
    await ensureSqlite();
    const { runRestoreDrill } = await import('../src/drill.mjs');
    if (typeof flags.backup !== 'string') {
      throw new Error('drill requires --backup <db-or-dir>.');
    }
    let config = {};
    if (typeof flags.config === 'string') {
      config = JSON.parse(readFileSync(resolve(flags.config), 'utf8'));
    }
    const cliAssetChecks = asArray(flags['asset-query']).map((query, index) => ({
      name: `query_${index + 1}`,
      query,
      pathColumn: 'path',
      idColumn: 'id',
    }));
    const cliAssertions = parseAssertions(asArray(flags.assert));
    const report = runRestoreDrill({
      backupPath: flags.backup,
      assetsDir: typeof flags.assets === 'string' ? flags.assets : null,
      assetChecks: [...(config.assetChecks ?? []), ...cliAssetChecks],
      assertions: [...(config.assertions ?? []), ...cliAssertions],
      checkOrphans: Boolean(flags['check-orphans'] ?? config.checkOrphans),
      strictOrphans: Boolean(flags['strict-orphans'] ?? config.strictOrphans),
      keepTemp: Boolean(flags['keep-temp']),
      restoreTo: typeof flags['restore-to'] === 'string' ? flags['restore-to'] : null,
    });
    if (typeof flags['report-md'] === 'string') {
      writeMdReport(flags['report-md'], report, 'sqlite-restore-drill');
    }
    if (flags.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatReport(report));
    }
    if (!report.ok) process.exitCode = 1;
    return;
  }

  throw new Error(`Unknown command: ${command}\n\n${USAGE}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
