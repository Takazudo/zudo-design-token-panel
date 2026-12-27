---
name: l-deps-bump
description: Explicit composite dependency review with before and after native audits.
---

Read scripts/agent-workflows/dependencies.md. Execute the composite procedure once using the exported composite function in dependencies.mjs and the local resolver. Forward exact filters, --json and --dry-run. Require explicit reviewed apply. Do not run a second first-party pass, release or deploy.
