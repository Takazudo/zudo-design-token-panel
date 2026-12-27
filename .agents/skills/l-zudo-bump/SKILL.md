---
name: l-zudo-bump
description: Plan @takazudo dependencies for all or exact names and apply only on explicit review.
---

Run node scripts/agent-workflows/resolve-bumps.mjs from root with all original arguments. Default all, or pass exact scoped package names separated by spaces. Use --json for structured output. --dry-run overrides --apply and permits reads only. Follow scripts/agent-workflows/dependencies.md. Never publish.
