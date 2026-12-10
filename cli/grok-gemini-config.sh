#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Grok Build <-> Gemini Swarm CLI Environment Configuration Script
# Bootstraps .parked-tasks/, .tracehandoff.rc.json, Git branch rules,
# Antigravity workflow prompts, and CLI park/resume hooks.
# ==============================================================================

PARKED_DIR=".parked-tasks"
BRANCH_PREFIX="parked/"
TARGET_BRANCH="main"
COMPILE_CMD="npm run build && npm test -- --runInBand"
GEMINI_MODEL="gemini-4-hydrogen"
MAX_DIFF_LINES="10"
AUTO_COMMIT="true"
INIT_GIT="false"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --parked-dir) PARKED_DIR="$2"; shift 2 ;;
    --branch-prefix) BRANCH_PREFIX="$2"; shift 2 ;;
    --target-branch) TARGET_BRANCH="$2"; shift 2 ;;
    --compile-cmd) COMPILE_CMD="$2"; shift 2 ;;
    --model) GEMINI_MODEL="$2"; shift 2 ;;
    --max-diff-lines) MAX_DIFF_LINES="$2"; shift 2 ;;
    --no-auto-commit) AUTO_COMMIT="false"; shift ;;
    --init-git) INIT_GIT="true"; shift ;;
    -h|--help)
      echo "Usage: $0 [--parked-dir .parked-tasks] [--branch-prefix parked/] [--target-branch main] [--compile-cmd '...'] [--model gemini-4-hydrogen] [--max-diff-lines 10] [--no-auto-commit] [--init-git]"
      exit 0
      ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

echo "[1/5] Checking CLI prerequisites..."
command -v node >/dev/null 2>&1 || { echo "Error: Node.js 18+ is required."; exit 1; }
command -v git >/dev/null 2>&1 || { echo "Error: git is required."; exit 1; }

if [[ -z "${GEMINI_API_KEY:-}" ]]; then
  echo "Warning: GEMINI_API_KEY is not currently exported in this shell."
  echo "         Export it before running the Gemini swarm: export GEMINI_API_KEY=..."
fi

if [[ "${INIT_GIT}" == "true" ]] && [[ ! -d ".git" ]]; then
  git init -b "${TARGET_BRANCH}"
fi

echo "[2/5] Creating ${PARKED_DIR}/ directory structure..."
mkdir -p "${PARKED_DIR}/traces" "${PARKED_DIR}/handoffs" "${PARKED_DIR}/archive" "scripts" ".agent/workflows"

echo "[3/5] Writing .tracehandoff.rc.json..."
cat > ".tracehandoff.rc.json" <<EOF
{
  "protocolVersion": "1.0.0",
  "parkedDir": "${PARKED_DIR}",
  "parkBranchPrefix": "${BRANCH_PREFIX}",
  "targetBranch": "${TARGET_BRANCH}",
  "compileCommand": "${COMPILE_CMD}",
  "model": "${GEMINI_MODEL}",
  "maxDiffLines": ${MAX_DIFF_LINES},
  "autoCommitOnVerify": ${AUTO_COMMIT}
}
EOF

echo "[4/5] Installing Grok park/resume scripts and Antigravity swarm workflow..."
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -f "${SCRIPT_DIR}/trace-diff-parser.mjs" ]]; then
  cp "${SCRIPT_DIR}/trace-diff-parser.mjs" "scripts/trace-diff-parser.mjs"
  chmod +x "scripts/trace-diff-parser.mjs"
fi
if [[ -f "${SCRIPT_DIR}/gemini-swarm-worker.mjs" ]]; then
  cp "${SCRIPT_DIR}/gemini-swarm-worker.mjs" "scripts/gemini-swarm-worker.mjs"
  chmod +x "scripts/gemini-swarm-worker.mjs"
fi

cat > "scripts/grok-park.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

CFG=".tracehandoff.rc.json"
PARK_DIR=$(node -e "console.log(require('./'+process.argv[1]).parkedDir)" "$CFG")
PREFIX=$(node -e "console.log(require('./'+process.argv[1]).parkBranchPrefix)" "$CFG")
TARGET_BRANCH=$(node -e "console.log(require('./'+process.argv[1]).targetBranch)" "$CFG")
COMPILE_CMD=$(node -e "console.log(require('./'+process.argv[1]).compileCommand)" "$CFG")

TASK_ID="${1:?Missing TASK_ID}"
TARGET_FILE="${2:?Missing TARGET_FILE}"
TRACE_FILE="${3:?Missing TRACE_FILE}"
REASON="${4:-Supply-chain destination wait/weight regression parked by Grok Build}"

BRANCH="${PREFIX}${TASK_ID}"
mkdir -p "${PARK_DIR}/traces"
cp "${TRACE_FILE}" "${PARK_DIR}/traces/${TASK_ID}.trace"

cat > "${PARK_DIR}/${TASK_ID}.json" <<TASK_EOF
{
  "schemaVersion": "1.0.0",
  "id": "${TASK_ID}",
  "status": "parked",
  "repoBranch": "${BRANCH}",
  "targetBranch": "${TARGET_BRANCH}",
  "targetFile": "${TARGET_FILE}",
  "compileCmd": "${COMPILE_CMD}",
  "parkedReason": "${REASON}",
  "tracePath": "${PARK_DIR}/traces/${TASK_ID}.trace",
  "createdAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
TASK_EOF

git checkout -B "${BRANCH}"
git add "${PARK_DIR}/${TASK_ID}.json" "${PARK_DIR}/traces/${TASK_ID}.trace"
git commit -m "chore(grok): park ${TASK_ID} for Gemini swarm diagnosis"
echo "[Grok Build] Parked ${TASK_ID} -> ${PARK_DIR}/${TASK_ID}.json"
EOF
chmod +x "scripts/grok-park.sh"

cat > "scripts/grok-resume.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

CFG=".tracehandoff.rc.json"
PARK_DIR=$(node -e "console.log(require('./'+process.argv[1]).parkedDir)" "$CFG")
AUTO_COMMIT=$(node -e "console.log(require('./'+process.argv[1]).autoCommitOnVerify)" "$CFG")

TASK_ID="${1:?Missing TASK_ID}"
TASK_FILE="${PARK_DIR}/${TASK_ID}.json"
HANDOFF_FILE="${PARK_DIR}/handoffs/${TASK_ID}.handoff.json"

if [[ ! -f "${HANDOFF_FILE}" ]]; then
  echo "Error: Handoff file not found at ${HANDOFF_FILE}"
  exit 1
fi

PATCH_PATH=$(node -e "console.log(require('./'+process.argv[1]).patch.patchPath)" "${HANDOFF_FILE}")
COMMIT_MSG=$(node -e "console.log(require('./'+process.argv[1]).patch.commitMessage)" "${HANDOFF_FILE}")
COMPILE_CMD=$(node -e "console.log(require('./'+process.argv[1]).patch.compileCommand)" "${HANDOFF_FILE}")
TARGET_FILE=$(node -e "console.log(require('./'+process.argv[1]).patch.targetFile)" "${HANDOFF_FILE}")

echo "[Grok Build] Checking minimal patch ${PATCH_PATH}..."
git apply --check "${PATCH_PATH}"
git apply "${PATCH_PATH}"

echo "[Grok Build] Compiling & testing: ${COMPILE_CMD}"
eval "${COMPILE_CMD}"

node -e "
  const fs = require('fs');
  const t = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  t.status = 'compiled';
  t.compiledAt = new Date().toISOString();
  fs.writeFileSync(process.argv[1], JSON.stringify(t, null, 2));
" "${TASK_FILE}"

if [[ "${AUTO_COMMIT}" == "true" ]]; then
  git add "${TARGET_FILE}" "${TASK_FILE}" "${HANDOFF_FILE}"
  git commit -m "${COMMIT_MSG}"
  echo "[Grok Build] Committed fix for ${TASK_ID}."
else
  echo "[Grok Build] Applied & compiled cleanly. Ready to commit: ${COMMIT_MSG}"
fi
EOF
chmod +x "scripts/grok-resume.sh"

echo "[5/5] Configuration complete. Run 'node scripts/gemini-swarm-worker.mjs' to process parked tasks."
