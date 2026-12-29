# Architecture

```mermaid
flowchart LR
  Live["Live SQLite + uploads"] --> Snap["src/snapshot.mjs (VACUUM INTO)"]
  Snap --> Manifest["backup.db + assets/ + manifest.json"]
  Manifest --> Copy["Isolated temp copy (+ -wal/-shm)"]
  Copy --> Drill["src/drill.mjs (replay + query_only)"]
  Drill --> Checks["integrity · FK · SHA-256 · orphans · SQL"]
  Checks --> Format["src/format.mjs (CLI / Markdown / JSON)"]
  Checks --> Restore["--restore-to (only if PASS & empty dir)"]
```

## Snapshot and manifest

`src/snapshot.mjs` produces a WAL-safe snapshot using SQLite `VACUUM INTO`, optionally copies the linked uploads directory, and writes `manifest.json` with SHA-256 digests and byte sizes for the database and every asset file.

## Isolated WAL replay and read-only lock

`src/drill.mjs` copies the source database (plus any sibling `-wal` and `-shm` files) into an isolated OS temp directory so the source backup is never modified. It opens the temp copy read-write first so SQLite cleanly replays uncheckpointed WAL frames, runs `PRAGMA integrity_check` and `PRAGMA foreign_key_check`, and then executes `PRAGMA query_only = ON;` before running any configured attachment queries or assertions. User queries are also filtered by `validateReadOnlyQuery()` to allow single-statement `SELECT`/`WITH` only.

## Attachment reconciliation and reporting

`resolveConfinedPath()` blocks absolute paths, NUL bytes, `..` traversal, symlink escapes, and dangling symlinks. Missing files, size mismatches, SHA-256 mismatches, and optional orphan files are collected in a structured report rendered by `src/format.mjs`. `--restore-to` copies files out only when every check passes and refuses non-empty target directories.

## Quality boundary

`sqlite-restore-drill` has zero runtime dependencies and uses built-in `node:sqlite` on Node.js 22.13+. It complements transport tools such as Litestream or `sqlite3 .backup` by proving the restored database and local uploads still match.
