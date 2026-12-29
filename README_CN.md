# sqlite-restore-drill

[English](README.md)

![sqlite-restore-drill 流程](assets/cover.svg)

**你的 SQLite 备份能正常打开，但数据库记录里引用的那 12 张照片还在吗？**

`sqlite-restore-drill` 是一个零运行时依赖的 Node.js 22+ 命令行工具：先对运行中的 WAL SQLite 数据库做一致性快照，再把数据库副本和本地附件目录放到隔离的临时目录里做联合恢复演练。

[Litestream](https://litestream.io/) 或 `sqlite3 .backup` 已经很擅长做备份本身；这个工具专注解决大家最容易忘记自动化的最后一步：**证明恢复出来的数据库，和它引用的每个附件文件都完整一致。**

## 5 秒直接体验（不需要自己的数据库）

```bash
node bin/sqlite-restore-drill.mjs demo
```

演示会自动生成一个合成相册数据库和 4 张附件，故意删掉 1 张被引用照片（`photos/portrait.jpg`）并放入 1 个孤儿文件（`photos/orphan-temp.bin`）：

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

此时进程退出码为 `1`。加上 `--fixed` 可看到全部通过的效果（退出码 `0`）。

## 核心特性

- **零外部依赖** — 直接使用 Node 22+ 内置 `node:sqlite`、`node:crypto`、`node:fs`。
- **WAL 安全快照** — 使用 `VACUUM INTO` 生成在线一致性副本并记录 SHA-256 `manifest.json`。
- **附件联合核对** — 检查缺失文件、大小不一致、SHA-256 被篡改以及未被引用的孤儿文件。
- **路径越界防护** — 拦截 `../`、绝对路径、空字节、盘符和指向附件目录外部的符号链接。
- **只读 SQL 守卫** — 拒绝非 `SELECT/WITH`、多语句和写操作关键字（`DELETE`/`DROP`/`ATTACH`/`PRAGMA`）。
- **CI / Cron 友好** — 支持 `--json` 输出和清晰退出码（`0` 通过、`1` 演练失败、`2` 参数错误）。

## 使用方式

```bash
# 1. 创建快照和 SHA-256 清单
npx sqlite-restore-drill snapshot --db ./data/app.db --assets ./data/uploads --out ./backups/2026-12-29

# 2. 生成检查配置
npx sqlite-restore-drill init --out restore-drill.json

# 3. 在临时目录运行隔离演练
npx sqlite-restore-drill drill --backup ./backups/2026-12-29 --config ./restore-drill.json
```

自动化示例见 [examples/nightly-drill.yml](examples/nightly-drill.yml) 和 [examples/cron-alert.sh](examples/cron-alert.sh)。同时内置 [SKILL.md](SKILL.md)，可供 Claude Code / Codex / OpenCode 直接调用。

## 测试

```bash
npm test
```

## 许可

MIT © 2026 qiaoxun08
