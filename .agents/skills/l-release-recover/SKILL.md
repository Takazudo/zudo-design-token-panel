---
name: l-release-recover
description: Explicitly recover a release by PR, run ID or version.
---

Read docs/releasing.md Step 1 and Failure recovery. Resolve the supplied identifier to the original remote ledger, merge, tag and runs. Verify version, target, channel, provenance and permissions before action. Resume only incomplete steps under the original authorization. Re-query unknown registry state once then park. Stop on mismatches or missing access. Never retag or republish. A failed back-sync needs sync alone.
