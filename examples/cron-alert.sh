#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="${1:-./backups/latest}"
CONFIG_FILE="${2:-./restore-drill.json}"

if ! node ./bin/sqlite-restore-drill.mjs drill --backup "$BACKUP_DIR" --config "$CONFIG_FILE" --json > /tmp/restore-drill-report.json; then
  echo "Restore drill FAILED for $BACKUP_DIR — inspect /tmp/restore-drill-report.json" >&2
  exit 1
fi

echo "Restore drill PASSED for $BACKUP_DIR"
