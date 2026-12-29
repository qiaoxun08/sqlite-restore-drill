---
name: sqlite-restore-drill
description: >-
  Verify SQLite backups together with linked local attachments/uploads in an
  isolated temporary directory. Use before shipping backup changes, investigating
  missing media after a restore, or adding nightly CI backup checks.
---

# sqlite-restore-drill

A backup that opens with `PRAGMA integrity_check` can still be broken if the
files referenced by your database rows are missing, truncated, tampered with,
or escaped outside the uploads root.

## Quick workflow

1. Run the built-in synthetic demo to confirm Node 22+ `node:sqlite` is available:
   ```bash
   node bin/sqlite-restore-drill.mjs demo
   node bin/sqlite-restore-drill.mjs demo --fixed --json
   ```
2. Take a WAL-safe online snapshot (`VACUUM INTO` + SHA-256 `manifest.json`):
   ```bash
   node bin/sqlite-restore-drill.mjs snapshot --db ./app.db --assets ./uploads --out ./backups/2026-12-29
   ```
3. Run the isolated restore drill with a read-only config:
   ```bash
   node bin/sqlite-restore-drill.mjs drill --backup ./backups/2026-12-29 --config ./restore-drill.json --json
   ```
4. Gate cron/CI on exit code:
   - `0`: integrity check, foreign keys, manifest SHA-256s, referenced attachments, and row assertions all passed.
   - `1`: backup failed verification (inspect JSON output).
   - `2`: invalid CLI usage or missing input path.

## Safety rules

- Queries in `restore-drill.json` must be single read-only `SELECT`/`WITH` statements.
- Never point `--assets` outside the backup copy when testing untrusted DB files.
- Always treat `escaped` findings (`parent_traversal`, `absolute_path`, `symlink_escape`) as high-severity incidents.
