# sqlite-restore-drill

[中文说明](README_CN.md) · [Usage](#usage) · [Agent Skill](SKILL.md) · [![CI](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml/badge.svg)](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) ![Node 22.13+](https://img.shields.io/badge/Node-%3E%3D22.13-339933.svg)

![sqlite-restore-drill pipeline](assets/cover.svg)

**Your SQLite backup opens fine. Are the 12 photos referenced by your rows actually there?**

`sqlite-restore-drill` is a **zero-dependency** Node.js 22.13+ CLI that snapshots live WAL SQLite databases and verifies both the database (including replaying uncheckpointed `-wal` frames!) and its linked local attachments/uploads inside an isolated temporary directory.

## Why not `sqlite3 .backup`, Litestream, or `PRAGMA integrity_check` alone?

| Check | `sqlite3 .backup` / Litestream | `PRAGMA integrity_check` | **sqlite-restore-drill** |
| --- | :---: | :---: | :---: |
| Take consistent backups | Great (use them!) | No | `VACUUM INTO` + SHA-256 manifest |
| Replay copied `-wal` in isolated temp dir | Backup tool dependent | Manual | **Built-in (then locks `query_only=ON`)** |
| Detect missing/tampered local attachments | No | No | **Missing, size drift & SHA-256 checks** |
| Detect orphan files & path/symlink escapes | No | No | **Built-in confinement guard** |
| CI/cron exit code (`0` / `1`) + JSON | Partial | Manual | **Built-in** |

## Try it in 5 seconds (no database required)

```bash
# Run directly from GitHub
npx github:qiaoxun08/sqlite-restore-drill demo

# Or clone locally
git clone https://github.com/qiaoxun08/sqlite-restore-drill.git
cd sqlite-restore-drill
node bin/sqlite-restore-drill.mjs demo
```

```text
FAIL  demo (broken-sample) (3 ms)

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

Exit code is `1`. Pass `--fixed` to see the passing drill (exit code `0`).

## Usage

### 1. Create a WAL-safe snapshot + SHA-256 manifest

```bash
npx github:qiaoxun08/sqlite-restore-drill snapshot \
  --db ./data/app.db \
  --assets ./data/uploads \
  --out ./backups/2026-12-29
```

### 2. Generate a drill config

```bash
npx github:qiaoxun08/sqlite-restore-drill init --out restore-drill.json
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
npx github:qiaoxun08/sqlite-restore-drill drill \
  --backup ./backups/2026-12-29 \
  --config ./restore-drill.json
```

You can also drill a raw `.db` file (including uncheckpointed `-wal` / `-shm` files):

```bash
npx github:qiaoxun08/sqlite-restore-drill drill \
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
