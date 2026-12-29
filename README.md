# sqlite-restore-drill

[中文说明](README_CN.md)

![sqlite-restore-drill pipeline](assets/cover.svg)

**Your SQLite backup opens fine. Are the 12 photos referenced by your rows actually there?**

`sqlite-restore-drill` is a zero-dependency Node.js 22+ CLI that snapshots live WAL SQLite databases and verifies both the database and its linked local attachments/uploads inside an isolated temporary directory.

Existing tools like [Litestream](https://litestream.io/) and `sqlite3 .backup` already handle streaming or file backups well. This tool focuses on the part people forget to automate: **proving the restored database and every file it points to still match.**

## Try it in 5 seconds (no database required)

```bash
node bin/sqlite-restore-drill.mjs demo
```

```text
FAIL  demo (broken-sample) (8 ms)

  Database integrity : ok
  Foreign keys       : ok
  Manifest digests   : 1 mismatches
    - photos/portrait.jpg (missing_manifest_asset)
  Attachments        : 3/4 ok · 1 missing · 0 escaped · 0 hash mismatch · 0 size mismatch · 1 orphans
    - MISSING  [photos] id=p-03 path=photos/portrait.jpg (file_not_found)
    - ORPHAN   photos/orphan-temp.bin
  Assertions         :
    - PASS  at least 4 photos (actual=4)
```

Exit code is `1`. Run `node bin/sqlite-restore-drill.mjs demo --fixed` to see the passing drill (exit code `0`).

## Why it matters

- **Zero runtime dependencies** — uses Node 22+'s built-in `node:sqlite`, `node:crypto`, and `node:fs`.
- **WAL-safe snapshots** — uses `VACUUM INTO` so live writers don't corrupt the backup copy.
- **Attachment reconciliation** — flags missing files, byte-size drift, SHA-256 tampering, and orphan files.
- **Path-escape defense** — rejects `../`, absolute paths, NUL bytes, Windows drive prefixes, and symlink escapes outside the assets root.
- **Read-only SQL guard** — rejects mutating keywords (`DELETE`, `DROP`, `ATTACH`, `PRAGMA`) and multi-statement queries in config files.
- **CI/cron friendly** — human table output or `--json`, plus clean exit codes (`0` pass, `1` fail, `2` usage error).

## Usage

### 1. Create a snapshot + SHA-256 manifest

```bash
npx sqlite-restore-drill snapshot \
  --db ./data/app.db \
  --assets ./data/uploads \
  --out ./backups/2026-12-29
```

### 2. Generate a drill config

```bash
npx sqlite-restore-drill init --out restore-drill.json
```

```json
{
  "assetChecks": [
    {
      "name": "photos",
      "query": "SELECT id, file_path AS path, bytes, sha256 FROM photos",
      "idColumn": "id",
      "pathColumn": "path",
      "bytesColumn": "bytes",
      "sha256Column": "sha256"
    }
  ],
  "assertions": [
    {
      "name": "at least 1 photo row",
      "query": "SELECT COUNT(*) AS count FROM photos",
      "minValue": 1
    }
  ],
  "checkOrphans": true,
  "strictOrphans": false
}
```

### 3. Run the isolated restore drill

```bash
npx sqlite-restore-drill drill \
  --backup ./backups/2026-12-29 \
  --config ./restore-drill.json
```

You can also drill a raw `.db` file without a manifest:

```bash
npx sqlite-restore-drill drill \
  --backup ./backups/app.db \
  --assets ./backups/uploads \
  --asset-query "SELECT id, file_path AS path FROM photos" \
  --assert "SELECT COUNT(*) FROM photos=1"
```

See [examples/nightly-drill.yml](examples/nightly-drill.yml) and [examples/cron-alert.sh](examples/cron-alert.sh) for automation recipes.

## Agent Skill

This repository includes [SKILL.md](SKILL.md) so Claude Code, Codex, and OpenCode can run restore drills and interpret failures directly.

## Development

```bash
npm test
```

## License

MIT © 2026 qiaoxun08
