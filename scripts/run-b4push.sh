#!/usr/bin/env bash
set -euo pipefail

# Before-push comprehensive check script for zudo-design-token-panel.
# Runs a local subset of the checks in .github/workflows/ci.yml (install,
# formatting, build, demo deploy builds, test, typecheck, lint) so common
# failures are caught before pushing. VRT, E2E and consumer-smoke checks run in CI only.

START_TIME=$(date +%s)
FAILURES=()

step() {
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "▶ $1"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
}

pass() {
  echo "✅ $1"
}

fail() {
  echo "❌ $1"
  FAILURES+=("$1")
}

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

# Machine-wide queue for heavy steps, shared by every agent session on this machine
# (owner's ~/.claude or ~/.codex). Absent on CI and on other machines → runs directly.
heavy() {
  local g="${HEAVY_GUARD:-}"
  [ -n "$g" ] || for c in "$HOME/.claude/scripts/heavy-guard.sh" "$HOME/.codex/scripts/heavy-guard.sh"; do
    [ -x "$c" ] && { g="$c"; break; }
  done
  if [ -n "$g" ] && [ -z "${CI:-}" ]; then "$g" -- "$@"; else "$@"; fi
}

# ── Step 1: Install dependencies ────────────────
step "Step 1/8: Install dependencies (frozen lockfile)"
if (cd "$ROOT_DIR" && pnpm install --frozen-lockfile); then
  pass "Dependencies installed"
else
  fail "Install dependencies"
fi

# ── Step 2: Formatting ──────────────────────────
step "Step 2/8: Formatting (pnpm format:md:check, pnpm format:code:check)"
if (cd "$ROOT_DIR" && pnpm format:md:check && pnpm format:code:check); then
  pass "Formatting passed"
else
  fail "Formatting"
fi

# ── Step 3: Build ───────────────────────────────
step "Step 3/8: Build (pnpm -r build)"
if (cd "$ROOT_DIR" && heavy pnpm build); then
  pass "Build passed"
else
  fail "Build"
fi

# ── Steps 3–4: Public demo deploy builds ────────
step "Step 4/8: Build Wind demo deploy artifact"
if (cd "$ROOT_DIR" && heavy pnpm --filter demo-zudowind build:deploy); then
  pass "Wind demo deploy build passed"
else
  fail "Wind demo deploy build"
fi

step "Step 5/8: Build CSS Modules demo deploy artifact"
if (cd "$ROOT_DIR" && heavy pnpm --filter demo-cssmodules build:deploy); then
  pass "CSS Modules demo deploy build passed"
else
  fail "CSS Modules demo deploy build"
fi

# ── Step 5: Tests ───────────────────────────────
step "Step 6/8: Tests (pnpm -r test)"
if (cd "$ROOT_DIR" && heavy pnpm test); then
  pass "All tests passed"
else
  fail "Tests"
fi

# ── Step 6: Typecheck ───────────────────────────
step "Step 7/8: Typecheck (pnpm -r typecheck)"
if (cd "$ROOT_DIR" && pnpm typecheck); then
  pass "Typecheck passed"
else
  fail "Typecheck"
fi

# ── Step 7: Lint ────────────────────────────────
step "Step 8/8: Lint (pnpm -r lint)"
if (cd "$ROOT_DIR" && pnpm lint); then
  pass "Lint passed"
else
  fail "Lint"
fi

# ── Summary ─────────────────────────────────────
END_TIME=$(date +%s)
DURATION=$((END_TIME - START_TIME))

echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  SUMMARY (${DURATION}s)"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"

if [ ${#FAILURES[@]} -eq 0 ]; then
  echo "✅ All checks passed! Safe to push."
  exit 0
else
  echo "❌ ${#FAILURES[@]} check(s) failed:"
  for f in "${FAILURES[@]}"; do
    echo "   - $f"
  done
  exit 1
fi
