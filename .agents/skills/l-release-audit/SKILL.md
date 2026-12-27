---
name: l-release-audit
description: Read-only audit of a proposed or final delivery against verified delivered content.
---

Read docs/releasing.md Steps 1–5. Without writes, compare the exact proposed tree and full included history against each target's verified delivered SHA and artifact. Report unknown baselines. For each changed API, default, compatibility break, migration or behavior, map affected exports and types to README, EN/JA guides, examples, templates, skills, per-package changelog and tests. Cite paths, evidence and gaps, with suggested fixes or reasons for no impact. Include combined semver, target skips and generated pack contents. Repeat on every final or bot revision. Never edit, build, tag or publish.
