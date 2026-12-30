# Changelog

## 0.1.1 - 2026-12-30

- Hardened `resolveConfinedPath` to walk existing ancestors for missing leaves, preserve missing leaf names in resolved paths, and reject dangling symlinks.
- Confined `manifest.database.file` and `manifest.assetsDir` inside the backup root before reading or restoring.
- Restricted restored database output names (including `-wal` / `-shm`) to plain basenames.

## 0.1.0 - 2026-12-29

- Initial zero-dependency release using Node.js 22+ `node:sqlite`.
- Added `snapshot` (`VACUUM INTO` + SHA-256 `manifest.json`), `drill`, `demo`, and `init` commands.
- Added integrity check, foreign-key check, manifest digest validation, missing/size/hash/orphan asset reconciliation, path traversal and symlink escape protection, and read-only SQL guards.
- Added `SKILL.md`, GitHub Actions nightly drill example, and cron alert example.
