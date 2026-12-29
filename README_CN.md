# sqlite-restore-drill

[English](README.md) · [使用方式](#使用方式) · [Agent Skill](SKILL.md) · [![CI](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml/badge.svg)](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE) ![Node 22.13+](https://img.shields.io/badge/Node-%3E%3D22.13-339933.svg)

![sqlite-restore-drill 流程](assets/cover.svg)

**你的 SQLite 备份能正常打开，但数据库记录里引用的那 12 张照片还在吗？**

`sqlite-restore-drill` 是一个 **零运行时依赖** 的 Node.js 22.13+ 命令行工具：先对运行中的 WAL SQLite 数据库做一致性快照，再把数据库副本（支持自动回放未 checkpoint 的 `-wal`！）和本地附件目录放到隔离的临时目录里做联合恢复演练。

## 为什么不只靠 `sqlite3 .backup` / Litestream / `integrity_check`？

| 检查项 | `sqlite3 .backup` / Litestream | `PRAGMA integrity_check` | **sqlite-restore-drill** |
| --- | :---: | :---: | :---: |
| 备份本身 | 非常擅长（继续用它们） | 否 | `VACUUM INTO` + SHA-256 清单 |
| 隔离临时目录回放 `-wal` | 视备份工具而定 | 手动 | **内置（随后锁定 `query_only=ON`）** |
| 核对本地附件缺失/篡改/大小 | 无 | 无 | **内置 SHA-256 与大小对账** |
| 孤儿文件与路径/符号链接逃逸 | 无 | 无 | **内置边界校验** |
| CI / Cron 退出码（`0`/`1`）+ JSON | 部分 | 手动 | **内置** |

## 5 秒直接体验（不需要自己的数据库）

```bash
# 直接从 GitHub 运行
npx github:qiaoxun08/sqlite-restore-drill demo

# 或克隆到本地运行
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

此时进程退出码为 `1`。加上 `--fixed` 可看到全部通过的效果（退出码 `0`）。

## 使用方式

```bash
# 1. 创建快照和 SHA-256 清单
npx github:qiaoxun08/sqlite-restore-drill snapshot --db ./data/app.db --assets ./data/uploads --out ./backups/2026-12-29

# 2. 生成检查配置
npx github:qiaoxun08/sqlite-restore-drill init --out restore-drill.json

# 3. 在临时目录运行隔离演练
npx github:qiaoxun08/sqlite-restore-drill drill --backup ./backups/2026-12-29 --config ./restore-drill.json
```

自动化示例见 [examples/nightly-drill.yml](examples/nightly-drill.yml) 和 [examples/cron-alert.sh](examples/cron-alert.sh)。同时内置 [SKILL.md](SKILL.md)，可供 Claude Code / Codex / OpenCode 直接调用。

## 测试

```bash
npm test
```

## 许可

MIT © 2026 qiaoxun08
