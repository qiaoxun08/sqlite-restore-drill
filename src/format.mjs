export function formatReport(report, { title = 'sqlite-restore-drill' } = {}) {
  const lines = [];
  const badge = report.ok ? 'PASS' : 'FAIL';
  lines.push(`${badge}  ${title} (${report.durationMs} ms)`);
  lines.push('');

  lines.push(`  Database integrity : ${report.dbIntegrity.ok ? 'ok' : 'FAILED'}`);
  if (!report.dbIntegrity.ok) {
    for (const detail of report.dbIntegrity.details) lines.push(`    - ${detail}`);
  }
  lines.push(`  Foreign keys       : ${report.foreignKeyErrors.length === 0 ? 'ok' : `${report.foreignKeyErrors.length} violations`}`);
  lines.push(`  Manifest digests   : ${report.manifestMismatches.length === 0 ? 'ok' : `${report.manifestMismatches.length} mismatches`}`);
  for (const mismatch of report.manifestMismatches) {
    lines.push(`    - ${mismatch.target} (${mismatch.reason ?? 'digest_mismatch'})`);
  }

  const a = report.assets;
  if (a.checked > 0 || a.orphans.length > 0) {
    lines.push(
      `  Attachments        : ${a.ok}/${a.checked} ok · ${a.missing.length} missing · ${a.escaped.length} escaped · ${a.hashMismatch.length} hash mismatch · ${a.sizeMismatch.length} size mismatch · ${a.orphans.length} orphans`,
    );
    for (const item of a.missing) lines.push(`    - MISSING  [${item.check}] id=${item.id} path=${item.path} (${item.reason})`);
    for (const item of a.escaped) lines.push(`    - ESCAPED  [${item.check}] id=${item.id} path=${item.path} (${item.reason})`);
    for (const item of a.hashMismatch) lines.push(`    - SHA256   [${item.check}] id=${item.id} path=${item.path}`);
    for (const item of a.sizeMismatch) lines.push(`    - SIZE     [${item.check}] id=${item.id} path=${item.path} expected=${item.expected} actual=${item.actual}`);
    for (const rel of a.orphans) lines.push(`    - ORPHAN   ${rel}`);
  }

  if (report.assertions.length > 0) {
    lines.push('  Assertions         :');
    for (const item of report.assertions) {
      lines.push(`    - ${item.passed ? 'PASS' : 'FAIL'}  ${item.name} (actual=${JSON.stringify(item.actual)})`);
    }
  }

  if (report.restoredTo) {
    lines.push('');
    lines.push(`  Restored copy      : ${report.restoredTo}`);
  }

  return lines.join('\n');
}

export function formatMarkdownReport(report, { title = 'sqlite-restore-drill' } = {}) {
  const lines = [];
  lines.push(`## ${report.ok ? 'PASS' : 'FAIL'} · ${title}`);
  lines.push('');
  lines.push('| Check | Result |');
  lines.push('| --- | --- |');
  lines.push(`| Database integrity | ${report.dbIntegrity.ok ? 'ok' : `FAILED (${report.dbIntegrity.details.join('; ')})`} |`);
  lines.push(`| Foreign keys | ${report.foreignKeyErrors.length === 0 ? 'ok' : `${report.foreignKeyErrors.length} violations`} |`);
  lines.push(`| Manifest digests | ${report.manifestMismatches.length === 0 ? 'ok' : `${report.manifestMismatches.length} mismatches`} |`);
  const a = report.assets;
  lines.push(`| Attachments | ${a.ok}/${a.checked} ok · ${a.missing.length} missing · ${a.escaped.length} escaped · ${a.hashMismatch.length} hash mismatch · ${a.sizeMismatch.length} size mismatch · ${a.orphans.length} orphans |`);
  lines.push(`| Assertions | ${report.assertions.filter((x) => x.passed).length}/${report.assertions.length} passed |`);
  if (report.restoredTo) lines.push(`| Restored to | \`${report.restoredTo}\` |`);

  const issues = [
    ...report.manifestMismatches.map((m) => `- Manifest mismatch: \`${m.target}\` (${m.reason ?? 'digest_mismatch'})`),
    ...a.missing.map((m) => `- Missing [${m.check}] \`${m.path}\` (id=\`${m.id}\`, ${m.reason})`),
    ...a.escaped.map((m) => `- Escaped [${m.check}] \`${m.path}\` (id=\`${m.id}\`, ${m.reason})`),
    ...a.hashMismatch.map((m) => `- SHA-256 mismatch [${m.check}] \`${m.path}\` (id=\`${m.id}\`)`),
    ...a.sizeMismatch.map((m) => `- Size mismatch [${m.check}] \`${m.path}\` (expected ${m.expected}, actual ${m.actual})`),
    ...a.orphans.map((rel) => `- Orphan file: \`${rel}\``),
    ...report.assertions.filter((x) => !x.passed).map((x) => `- Failed assertion: ${x.name} (${x.reason})`),
  ];

  if (issues.length > 0) {
    lines.push('');
    lines.push('### Findings');
    lines.push('');
    lines.push(...issues);
  }
  return lines.join('\n') + '\n';
}
