[![sqlite-restore-drill — 验证 SQLite 备份与关联附件在恢复后依然完整](assets/cover.png)](https://demo.xunqiao.xyz/sqlite-restore-drill/?lang=zh)

[在线模拟器](https://demo.xunqiao.xyz/sqlite-restore-drill/?lang=zh)（[GitHub Pages 海外备用](https://qiaoxun08.github.io/sqlite-restore-drill/)） · [复现故障](#复现库能打开但照片丢了) · [快照与演练](#快照演练与导出) · [示例报告](docs/sample-report.md) · [定时巡检](examples/nightly-drill.yml) · [更多项目](https://xunqiao.xyz/projects) · [English](README.md)

`PRAGMA integrity_check` 返回 `ok`，但数据库记录里引用的 `photos/portrait.jpg` 其实丢了。`sqlite-restore-drill` 用零运行时依赖的 Node.js 22.13+ 做 WAL 安全快照（`VACUUM INTO`），在隔离临时目录回放 `-wal` 后锁定 `query_only = ON`，同时核对数据库完整性和本地附件文件是否齐全、未篡改、未越界。

<p align="center">
  <img src="assets/terminal-demo.png" width="780" alt="双栏终端输出对比 sqlite-restore-drill demo（FAIL，退出码 1）和 demo --fixed（PASS，退出码 0）">
</p>

## 复现「库能打开但照片丢了」

```bash
# 缺失 photos/portrait.jpg，退出码为 1
npx sqlite-restore-drill demo

# 修复后的完整备份，退出码为 0
npx sqlite-restore-drill demo --fixed
```

1. **数据库本身通过** — `PRAGMA integrity_check` 与 `PRAGMA foreign_key_check` 均为 `ok`。
2. **清单与附件报警** — 记录 `id=p-03` 引用的 `photos/portrait.jpg` 在磁盘缺失，同时检出孤儿文件 `photos/orphan-temp.bin`。
3. **CI / 定时任务可拦截** — 损坏备份退出码 `1`，全部 `4/4` 附件对齐时退出码 `0`。

## 快照、演练与导出

```bash
# 1. 创建 WAL 安全快照和 SHA-256 清单
npx sqlite-restore-drill snapshot \
  --db ./data/app.db \
  --assets ./data/uploads \
  --out ./backups/latest

# 2. 生成检查配置文件
npx sqlite-restore-drill init --out restore-drill.json

# 3. 隔离演练，输出 Markdown 报告，并在全部通过时导出到空目录
npx sqlite-restore-drill drill \
  --backup ./backups/latest \
  --config ./restore-drill.json \
  --report-md ./restore-report.md \
  --restore-to ./verified-restore
```

`--restore-to` 仅在所有检查都通过时写入，且拒绝覆盖非空目录。

定时巡检可直接参考 [examples/nightly-drill.yml](examples/nightly-drill.yml) 或自托管脚本 [examples/cron-alert.sh](examples/cron-alert.sh)。

<details>
<summary>检查项、配置格式、CLI 参数与退出码</summary>

| 检查项 | 作用 |
| --- | --- |
| `integrity_check` 与 `foreign_key_check` | 在临时副本回放 `-wal`/`-shm` 后验证 SQLite 结构与外键完整性 |
| 清单 SHA-256 校验 | 核对数据库文件及 `manifest.json` 中记录的每个附件哈希 |
| 附件对账 | 检查 `assetChecks` 查询返回的路径是否存在、大小/哈希是否匹配 |
| 路径安全围栏 | 拦截绝对路径、`..` 越界、空字节、符号链接逃逸和悬空符号链接 |
| 孤儿文件检测 | 列出磁盘上未被数据库引用的文件（加 `--strict-orphans` 会判失败） |
| 业务断言 | 仅允许单条 `SELECT`/`WITH` 查询，支持 `equals`、`minValue`、`minRows` |

`init` 生成的 `restore-drill.json` 结构：

```json
{
  "assetChecks": [
    {
      "name": "uploads",
      "query": "SELECT id, file_path AS path, bytes, sha256 FROM photos",
      "idColumn": "id",
      "pathColumn": "path",
      "bytesColumn": "bytes",
      "sha256Column": "sha256"
    }
  ],
  "assertions": [
    { "name": "photos count >= 1", "query": "SELECT COUNT(*) AS count FROM photos", "minValue": 1 }
  ],
  "checkOrphans": true,
  "strictOrphans": false
}
```

其他 `drill` 参数：`--assets <dir>`、`--asset-query <sql>`、`--assert <sql>=<min>`、`--check-orphans`、`--strict-orphans`、`--keep-temp`、`--restore-to <empty-dir>`、`--report-md <file>`、`--json`。

| 退出码 | 含义 |
| ---: | --- |
| `0` | 完整性、外键、清单、附件与断言全部通过 |
| `1` | 存在任意检查失败（或 `--strict-orphans` 下发现孤儿文件） |
| `2` | 参数错误、备份不存在、`--restore-to` 非空或包含非法 SQL |

</details>

<details>
<summary>如何与 Litestream 或 sqlite3 .backup 配合</summary>

备份传输本身可继续使用 [Litestream](https://litestream.io/) 或 `sqlite3 .backup`；`sqlite-restore-drill` 负责在事故发生前证明：恢复出来的 SQLite 文件（含未 checkpoint 的 WAL）与它引用的本地附件目录确实完全一致。

Markdown 报告样例见 [docs/sample-report.md](docs/sample-report.md)，Agent 协作说明见 [SKILL.md](SKILL.md)。

</details>

## 代码导览

| 能力 | 实现 | 测试与示例 |
| --- | --- | --- |
| WAL 安全快照与 SHA-256 清单 | [src/snapshot.mjs](src/snapshot.mjs) | [tests/drill.test.mjs](tests/drill.test.mjs) |
| 隔离回放、路径围栏与演练引擎 | [src/drill.mjs](src/drill.mjs) | [tests/drill.test.mjs](tests/drill.test.mjs) |
| 终端与 Markdown 报告格式 | [src/format.mjs](src/format.mjs) | [docs/sample-report.md](docs/sample-report.md) |
| 内置损坏/正常对照示例 | [src/demo.mjs](src/demo.mjs) | [examples/cron-alert.sh](examples/cron-alert.sh) |

零运行时依赖，基于 Node.js 22.13+ 内置 `node:sqlite`。整个演练在临时副本中执行，绝不修改原始备份。

运行 `npm test` 验证全部 11 项测试（涵盖 WAL 恢复、文件篡改、符号链接逃逸、孤儿文件及 `--restore-to`）。

[架构](ARCHITECTURE.md) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md) · [更新记录](CHANGELOG.md) · [MIT](LICENSE)

[![CI](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml/badge.svg)](https://github.com/qiaoxun08/sqlite-restore-drill/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/sqlite-restore-drill.svg)](https://www.npmjs.com/package/sqlite-restore-drill) [![MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
