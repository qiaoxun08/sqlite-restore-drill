# sqlite-restore-drill

`PRAGMA integrity_check` returns `ok`, yet `photos/portrait.jpg` is missing from the backup. `sqlite-restore-drill` takes a WAL-safe snapshot (`VACUUM INTO`), replays copied `-wal` frames in an isolated temp directory, locks the connection to `query_only = ON`, and checks every referenced local attachment against the database rows. Zero runtime dependencies, Node.js 22.13+.

[Sample report](docs/sample-report.md) · [简体中文](README_CN.md) · [Nightly workflow](examples/nightly-drill.yml) · [Agent Skill](SKILL.md) · [![CI](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml/badge.svg)](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![sqlite-restore-drill pipeline](assets/cover.svg)

## Reproduce the missing-photo failure in 5 seconds

```bash
npx github:qiaoxun08/sqlite-restore-drill demo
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

Exit code is `1`. Run `npx github:qiaoxun08/sqlite-restore-drill demo --fixed` for exit code `0`.

## Snapshot, drill, and restore

```bash
# 1. WAL-safe snapshot + SHA-256 manifest
npx github:qiaoxun08/sqlite-restore-drill snapshot --db ./data/app.db --assets ./data/uploads --out ./backups/latest

# 2. Generate a config file
npx github:qiaoxun08/sqlite-restore-drill init --out restore-drill.json

# 3. Verify in an isolated temp dir, write a PR/CI Markdown summary, or export only if verified
npx github:qiaoxun08/sqlite-restore-drill drill \
  --backup ./backups/latest \
  --config ./restore-drill.json \
  --report-md ./restore-report.md \
  --restore-to ./verified-restore
```

`--restore-to` only copies files when every check passes and refuses to write into a non-empty directory.

Keep using [Litestream](https://litestream.io/) or `sqlite3 .backup` for backup transport — use `sqlite-restore-drill` to prove the backup and its linked uploads actually match before you need them.

[Snapshot](src/snapshot.mjs) · [Drill engine](src/drill.mjs) · [Report formatter](src/format.mjs) · [Cron recipe](examples/cron-alert.sh) · [Tests](tests/drill.test.mjs)

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [MIT](LICENSE)
