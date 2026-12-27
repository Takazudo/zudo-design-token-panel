---
name: l-release
description: Explicitly ship a frozen zdtp round with optional major, minor, patch, next or stable.
---

Read and follow docs/releasing.md from the repository root, starting at Step 1. Stop if unavailable. Accept the original bump argument unchanged. Explicit make-release and l-make-release calls also count as deliberate requests under Step 3. Loose requests require confirmation. Invoke l-release-audit before edits and on final content. Use l-release-recover for an existing round. No dist-tag maintenance.

Cloud callers use the PR route. Linked worktrees hand off pushes to the primary checkout. Claude Code Cloud lacks gh login and tag push rights. Use Route C on main via actions_run_trigger (run_workflow) if available or ask the operator. Never add credentials or alter settings. Watch the correlated release.yml run (gh run watch with --exit-status where available) and verify complete status. Never create a GitHub Release manually outside the recovery table.
