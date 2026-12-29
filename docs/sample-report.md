## FAIL · demo (broken-sample)

| Check | Result |
| --- | --- |
| Database integrity | ok |
| Foreign keys | ok |
| Manifest digests | 1 mismatches |
| Attachments | 3/4 ok · 1 missing · 0 escaped · 0 hash mismatch · 0 size mismatch · 1 orphans |
| Assertions | 1/1 passed |

### Findings

- Manifest mismatch: `photos/portrait.jpg` (missing_manifest_asset)
- Missing [photos] `photos/portrait.jpg` (id=`p-03`, file_not_found)
- Orphan file: `photos/orphan-temp.bin`
