# sqlite-restore-drill

`PRAGMA integrity_check` 返回 `ok`，但数据库记录里引用的 `photos/portrait.jpg` 其实丢了。`sqlite-restore-drill` 用零运行时依赖的 Node.js 22.13+ 做 WAL 安全快照（`VACUUM INTO`），在隔离临时目录回放 `-wal` 后锁定 `query_only = ON`，同时核对数据库完整性和本地附件文件是否齐全、未被篡改、未越界。

[示例报告](docs/sample-report.md) · [English](README.md) · [定时巡检配置](examples/nightly-drill.yml) · [Agent Skill](SKILL.md) · [![CI](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml/badge.svg)](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![sqlite-restore-drill 流程](assets/cover.svg)

## 5 秒复现「库能打开但照片丢了」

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

退出码为 `1`；加上 `--fixed` 则全部通过（退出码 `0`）。

## 快照、演练与导出

```bash
# 1. 创建 WAL 安全快照和 SHA-256 清单
npx github:qiaoxun08/sqlite-restore-drill snapshot --db ./data/app.db --assets ./data/uploads --out ./backups/latest

# 2. 生成检查配置
npx github:qiaoxun08/sqlite-restore-drill init --out restore-drill.json

# 3. 隔离演练，输出 Markdown 报告，并在全部通过时导出到空目录
npx github:qiaoxun08/sqlite-restore-drill drill \
  --backup ./backups/latest \
  --config ./restore-drill.json \
  --report-md ./restore-report.md \
  --restore-to ./verified-restore
```

`--restore-to` 仅在所有检查都通过时写入，且拒绝覆盖非空目录。备份传输本身可继续用 [Litestream](https://litestream.io/) 或 `sqlite3 .backup`。

[快照实现](src/snapshot.mjs) · [演练引擎](src/drill.mjs) · [报告格式](src/format.mjs) · [Cron 示例](examples/cron-alert.sh) · [测试](tests/drill.test.mjs)

[更新记录](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [MIT](LICENSE)
