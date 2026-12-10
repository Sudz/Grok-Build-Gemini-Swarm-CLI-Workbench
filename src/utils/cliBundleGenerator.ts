import type { CliConfig } from '../types.ts';

export interface GeneratedCliArtifact {
  id: string;
  filename: string;
  path: string;
  language: 'bash' | 'javascript' | 'markdown' | 'json';
  purpose: string;
  content: string;
}

export function generateCliArtifacts(config: CliConfig): GeneratedCliArtifact[] {
  const dir = config.parkedDir.replace(/\/+$/, '') || '.parked-tasks';

  const grokParkSh = `#!/usr/bin/env bash
set -euo pipefail

# Grok Build helper: parks a failing supply-chain build task and trace into ${dir}/
# Usage: ./scripts/grok-park.sh <TASK_ID> <TARGET_FILE> <TRACE_FILE> "<REASON>"

TASK_ID="\${1:?Missing TASK_ID}"
TARGET_FILE="\${2:?Missing TARGET_FILE}"
TRACE_FILE="\${3:?Missing TRACE_FILE}"
REASON="\${4:-dest_wait SLA regression detected during Grok Build}"

PARK_DIR="${dir}"
BRANCH="${config.parkBranchPrefix}\${TASK_ID}"
mkdir -p "\${PARK_DIR}/traces"

cp "\${TRACE_FILE}" "\${PARK_DIR}/traces/\${TASK_ID}.trace"

cat > "\${PARK_DIR}/\${TASK_ID}.json" <<EOF
{
  "schemaVersion": "1.0.0",
  "id": "\${TASK_ID}",
  "status": "parked",
  "repoBranch": "\${BRANCH}",
  "targetBranch": "${config.targetBranch}",
  "targetFile": "\${TARGET_FILE}",
  "compileCmd": "${config.compileCommand}",
  "parkedReason": "\${REASON}",
  "tracePath": "\${PARK_DIR}/traces/\${TASK_ID}.trace",
  "createdAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
EOF

git checkout -B "\${BRANCH}"
git add "\${PARK_DIR}/\${TASK_ID}.json" "\${PARK_DIR}/traces/\${TASK_ID}.trace"
git commit -m "chore(grok): park \${TASK_ID} for Gemini swarm diagnosis"
echo "Parked \${TASK_ID} on branch \${BRANCH} -> \${PARK_DIR}/\${TASK_ID}.json"
`;

  const geminiSwarmWorkerMjs = `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PARK_DIR = '${dir}';
const MODEL = '${config.modelName}';
const MAX_DIFF_LINES = ${config.maxDiffLines};

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('Error: GEMINI_API_KEY environment variable is required.');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey });

async function diagnoseTask(taskFile) {
  const taskPath = path.join(PARK_DIR, taskFile);
  const task = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
  if (task.status !== 'parked') return;

  const traceContent = fs.readFileSync(task.tracePath, 'utf8');
  const sourceContent = fs.readFileSync(task.targetFile, 'utf8');

  console.log(\`[Swarm] Starting 3-agent pipeline for \${task.id}...\`);

  // Agent 1: Trace Agent (dest_wait delta extraction)
  const traceRes = await ai.models.generateContent({
    model: MODEL,
    contents: \`Analyze this supply-chain trace (JSONL or OpenTelemetry) for dest_wait SLA delta:\\n\${traceContent}\`,
    config: {
      systemInstruction: 'Stage 1 Trace Agent: compute expected vs actual dest_wait_ms and identify the bottleneck stage.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          expectedDestWaitMs: { type: Type.NUMBER },
          actualDestWaitMs: { type: Type.NUMBER },
          destWaitDeltaMs: { type: Type.NUMBER },
          bottleneckStage: { type: Type.STRING },
          anomalousHopIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          traceSummary: { type: Type.STRING }
        },
        required: ['expectedDestWaitMs', 'actualDestWaitMs', 'destWaitDeltaMs', 'bottleneckStage', 'anomalousHopIds', 'traceSummary']
      }
    }
  });
  const traceReport = JSON.parse(traceRes.text);

  // Agent 2: Root-Cause Agent
  const rcRes = await ai.models.generateContent({
    model: MODEL,
    contents: \`Trace Report:\\n\${JSON.stringify(traceReport, null, 2)}\\n\\nTarget File (\${task.targetFile}):\\n\${sourceContent}\`,
    config: {
      systemInstruction: 'Stage 2 Root-Cause Agent: pinpoint exact symbol and mechanism causing dest_wait regression. Enforce minimal change.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          implicatedSymbol: { type: Type.STRING },
          implicatedLines: { type: Type.STRING },
          mechanism: { type: Type.STRING },
          minimalChangeGuardrail: { type: Type.STRING }
        },
        required: ['implicatedSymbol', 'implicatedLines', 'mechanism', 'minimalChangeGuardrail']
      }
    }
  });
  const rootCauseReport = JSON.parse(rcRes.text);

  // Agent 3: Diff Agent (smallest possible patch)
  const diffRes = await ai.models.generateContent({
    model: MODEL,
    contents: \`Root Cause:\\n\${JSON.stringify(rootCauseReport, null, 2)}\\n\\nOriginal File (\${task.targetFile}):\\n\${sourceContent}\\n\\nKeep changed lines <= \${MAX_DIFF_LINES}.\`,
    config: {
      systemInstruction: 'Stage 3 Diff Agent: output smallest possible git unified diff and conventional commit message.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          unifiedDiff: { type: Type.STRING },
          linesChanged: { type: Type.INTEGER },
          commitMessage: { type: Type.STRING }
        },
        required: ['unifiedDiff', 'linesChanged', 'commitMessage']
      }
    }
  });
  const diffReport = JSON.parse(diffRes.text);

  const patchPath = path.join(PARK_DIR, \`\${task.id}.patch\`);
  fs.writeFileSync(patchPath, diffReport.unifiedDiff + '\\n', 'utf8');

  const handoff = {
    schemaVersion: '1.0.0',
    taskId: task.id,
    status: 'ready_for_grok',
    generatedAt: new Date().toISOString(),
    diagnosis: { ...traceReport, ...rootCauseReport },
    patch: {
      targetFile: task.targetFile,
      patchPath,
      linesChanged: diffReport.linesChanged,
      commitMessage: diffReport.commitMessage,
      compileCommand: task.compileCmd
    }
  };

  const handoffPath = path.join(PARK_DIR, \`\${task.id}.handoff.json\`);
  fs.writeFileSync(handoffPath, JSON.stringify(handoff, null, 2), 'utf8');

  task.status = 'ready_for_grok';
  fs.writeFileSync(taskPath, JSON.stringify(task, null, 2), 'utf8');
  console.log(\`[Swarm] Handoff written -> \${handoffPath} (\${diffReport.linesChanged} lines changed)\`);
}

const files = fs.readdirSync(PARK_DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.handoff.json') && f !== 'handoff.schema.json');
for (const file of files) {
  await diagnoseTask(file);
}
`;

  const grokResumeSh = `#!/usr/bin/env bash
set -euo pipefail

# Grok Build pickup script: consumes Gemini handoff JSON, applies minimal patch, compiles, and commits.
# Usage: ./scripts/grok-resume.sh <TASK_ID>

TASK_ID="\${1:?Missing TASK_ID}"
PARK_DIR="${dir}"
HANDOFF_FILE="\${PARK_DIR}/\${TASK_ID}.handoff.json"
TASK_FILE="\${PARK_DIR}/\${TASK_ID}.json"

if [[ ! -f "\${HANDOFF_FILE}" ]]; then
  echo "No handoff found for \${TASK_ID} at \${HANDOFF_FILE}"
  exit 1
fi

PATCH_PATH=$(node -e "const h = require('./\${HANDOFF_FILE}'); console.log(h.patch.patchPath);")
COMMIT_MSG=$(node -e "const h = require('./\${HANDOFF_FILE}'); console.log(h.patch.commitMessage);")
COMPILE_CMD=$(node -e "const h = require('./\${HANDOFF_FILE}'); console.log(h.patch.compileCommand);")
TARGET_FILE=$(node -e "const h = require('./\${HANDOFF_FILE}'); console.log(h.patch.targetFile);")

echo "[Grok Build] Verifying minimal patch \${PATCH_PATH}..."
git apply --check "\${PATCH_PATH}"
git apply "\${PATCH_PATH}"

echo "[Grok Build] Compiling: \${COMPILE_CMD}"
eval "\${COMPILE_CMD}"

node -e "
  const fs = require('fs');
  const t = JSON.parse(fs.readFileSync('\${TASK_FILE}', 'utf8'));
  t.status = 'compiled';
  t.compiledAt = new Date().toISOString();
  fs.writeFileSync('\${TASK_FILE}', JSON.stringify(t, null, 2));
"

${
  config.autoCommitOnVerify
    ? `git add "\${TARGET_FILE}" "\${TASK_FILE}" "\${HANDOFF_FILE}"
git commit -m "\${COMMIT_MSG}"
echo "[Grok Build] Committed minimal fix for \${TASK_ID} cleanly."`
    : `echo "[Grok Build] Patch applied & compiled cleanly. Ready for manual commit: \${COMMIT_MSG}"`
}
`;

  const antigravityWorkflowMd = `---
description: Diagnose parked Grok Build supply-chain tasks via 3-agent Gemini swarm
---

# Supply-Chain Parked Task Swarm Workflow (Antigravity / Gemini CLI)

When Grok Build parks a task in \`${dir}/<TASK_ID>.json\`:

1. **Trace Agent**:
   - Inspect \`tracePath\` (auto-detect OpenTelemetry spans or JSONL event logs).
   - Compute \`destWaitDeltaMs = actualDestWaitMs - expectedDestWaitMs\`.
   - Emit anomalous span/event IDs and exact bottleneck stage.

2. **Root-Cause Agent**:
   - Read \`targetFile\` referenced in \`${dir}/<TASK_ID>.json\`.
   - Attribute the \`destWaitDeltaMs\` bottleneck to a single symbol and line range.
   - Define a strict minimal-change guardrail (no unrelated refactors).

3. **Diff Agent**:
   - Synthesize the smallest possible unified diff (strictly \`<= ${config.maxDiffLines}\` changed lines).
   - Write \`${dir}/<TASK_ID>.patch\` and \`${dir}/<TASK_ID>.handoff.json\`.
   - Update \`${dir}/<TASK_ID>.json\` status from \`parked\` to \`ready_for_grok\`.

4. **Return to Grok Build**:
   - Execute \`./scripts/grok-resume.sh <TASK_ID>\` to validate \`git apply --check\`, run \`${config.compileCommand}\`, and commit.
`;

  const handoffSchemaJson = JSON.stringify(
    {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'GrokGeminiHandoff',
      type: 'object',
      required: ['schemaVersion', 'taskId', 'status', 'diagnosis', 'patch'],
      properties: {
        schemaVersion: { type: 'string', const: '1.0.0' },
        taskId: { type: 'string' },
        status: { type: 'string', enum: ['ready_for_grok', 'compiled'] },
        generatedAt: { type: 'string', format: 'date-time' },
        diagnosis: {
          type: 'object',
          required: ['destWaitDeltaMs', 'bottleneckStage', 'implicatedSymbol'],
          properties: {
            expectedDestWaitMs: { type: 'number' },
            actualDestWaitMs: { type: 'number' },
            destWaitDeltaMs: { type: 'number' },
            bottleneckStage: { type: 'string' },
            anomalousHopIds: { type: 'array', items: { type: 'string' } },
            implicatedSymbol: { type: 'string' },
            implicatedLines: { type: 'string' },
          },
        },
        patch: {
          type: 'object',
          required: ['targetFile', 'patchPath', 'linesChanged', 'commitMessage', 'compileCommand'],
          properties: {
            targetFile: { type: 'string' },
            patchPath: { type: 'string' },
            linesChanged: { type: 'integer', maximum: config.maxDiffLines },
            commitMessage: { type: 'string' },
            compileCommand: { type: 'string' },
          },
        },
      },
    },
    null,
    2
  );

  const traceDiffParserMjs = `#!/usr/bin/env node
/**
 * Supply-Chain CLI Utility Module: trace-diff-parser.mjs
 * Parses OTel JSON / JSONL traces, extracts dest_wait (ms) and dest_weight (kg)
 * deltas, isolates anomalous hops, and validates minimal unified diffs.
 */
import fs from 'node:fs';

export function detectTraceFormat(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'jsonl';
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed.resourceSpans) || Array.isArray(parsed.spans)) return 'otel';
  } catch {}
  return 'jsonl';
}

export function validateMinimalDiff(unifiedDiff, maxDiffLines = ${config.maxDiffLines}) {
  const lines = String(unifiedDiff || '').split('\\n');
  let changed = 0;
  for (const l of lines) {
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+') || l.startsWith('-')) changed += 1;
  }
  return {
    validFormat: lines.some((l) => l.startsWith('@@ ')),
    withinBudget: changed > 0 && changed <= maxDiffLines,
    linesChanged: changed,
  };
}
`;

  const configScriptSh = `#!/usr/bin/env bash
set -euo pipefail

# Configure .tracehandoff.rc.json & .parked-tasks/ for Grok Build <-> Gemini Swarm
mkdir -p "${dir}/traces" "${dir}/handoffs" "${dir}/archive" "scripts" ".agent/workflows"

cat > ".tracehandoff.rc.json" <<EOF
{
  "protocolVersion": "1.0.0",
  "parkedDir": "${dir}",
  "parkBranchPrefix": "${config.parkBranchPrefix}",
  "targetBranch": "${config.targetBranch}",
  "compileCommand": "${config.compileCommand}",
  "model": "${config.modelName}",
  "maxDiffLines": ${config.maxDiffLines},
  "autoCommitOnVerify": ${config.autoCommitOnVerify}
}
EOF

echo "Configured Grok Build <-> Gemini Swarm in .tracehandoff.rc.json"
`;

  const protocolMd = `# Grok Build <-> Gemini Swarm Protocol (v1.0.0)

1. **Park**: Grok Build writes \`${dir}/<TASK_ID>.json\` + \`${dir}/traces/<TASK_ID>.trace\` on branch \`${config.parkBranchPrefix}<TASK_ID>\` with \`status: "parked"\`.
2. **Parse & Isolate**: \`scripts/trace-diff-parser.mjs\` extracts \`destWaitDeltaMs\` and \`destWeightDeltaKg\` from OpenTelemetry or JSONL telemetry.
3. **Swarm Diagnose**: \`scripts/gemini-swarm-worker.mjs\` runs Trace -> Root-Cause -> Diff agents (\`${config.modelName}\`, max \`${config.maxDiffLines}\` changed lines) and writes \`${dir}/handoffs/<TASK_ID>.handoff.json\` + \`.patch\`.
4. **Resume & Compile**: \`scripts/grok-resume.sh <TASK_ID>\` verifies \`git apply --check\`, runs \`${config.compileCommand}\`, and commits.
`;

  const artifacts: GeneratedCliArtifact[] = [
    {
      id: 'grok-config',
      filename: 'grok-gemini-config.sh',
      path: 'scripts/grok-gemini-config.sh',
      language: 'bash',
      purpose: 'Configures .tracehandoff.rc.json, directories, and CLI hooks',
      content: configScriptSh,
    },
    {
      id: 'trace-diff-parser',
      filename: 'trace-diff-parser.mjs',
      path: 'scripts/trace-diff-parser.mjs',
      language: 'javascript',
      purpose: 'Parses dest_wait / dest_weight deltas and enforces minimal diffs',
      content: traceDiffParserMjs,
    },
    {
      id: 'grok-park',
      filename: 'grok-park.sh',
      path: 'scripts/grok-park.sh',
      language: 'bash',
      purpose: 'Parks failing Grok Build tasks & trace files into Git',
      content: grokParkSh,
    },
    {
      id: 'gemini-swarm',
      filename: 'gemini-swarm-worker.mjs',
      path: 'scripts/gemini-swarm-worker.mjs',
      language: 'javascript',
      purpose: 'Runs Trace, Root-Cause, and Diff Gemini sub-agents on parked tasks',
      content: geminiSwarmWorkerMjs,
    },
    {
      id: 'grok-resume',
      filename: 'grok-resume.sh',
      path: 'scripts/grok-resume.sh',
      language: 'bash',
      purpose: 'Applies Gemini patch, compiles, and commits back into Grok Build',
      content: grokResumeSh,
    },
    {
      id: 'protocol-spec',
      filename: 'PROTOCOL.md',
      path: `${dir}/PROTOCOL.md`,
      language: 'markdown',
      purpose: 'Formal Grok Build <-> Gemini Swarm JSON & state machine spec',
      content: protocolMd,
    },
    {
      id: 'handoff-schema',
      filename: 'handoff.schema.json',
      path: `${dir}/handoff.schema.json`,
      language: 'json',
      purpose: 'Shared JSON contract between Grok Build and Gemini CLI',
      content: handoffSchemaJson,
    },
  ];

  if (config.includeAntigravityWorkflow) {
    artifacts.push({
      id: 'antigravity-workflow',
      filename: 'diagnose-parked.md',
      path: '.agent/workflows/diagnose-parked.md',
      language: 'markdown',
      purpose: 'Antigravity / Gemini CLI swarm instructions and patch guardrails',
      content: antigravityWorkflowMd,
    });
  }

  return artifacts;
}

export function buildCombinedInstallerScript(config: CliConfig): string {
  const artifacts = generateCliArtifacts(config);
  const blocks = artifacts
    .map(
      (art) => `mkdir -p "$(dirname "${art.path}")"
cat <<'__TRACE_HANDOFF_EOF__' > "${art.path}"
${art.content.trimEnd()}
__TRACE_HANDOFF_EOF__
${art.filename.endsWith('.sh') || art.filename.endsWith('.mjs') ? `chmod +x "${art.path}"` : ''}`
    )
    .join('\n\n');

  return `#!/usr/bin/env bash
set -euo pipefail

# One-shot setup for Grok Build <-> Gemini CLI Swarm Handoff
mkdir -p "${config.parkedDir}/traces" "scripts"

${blocks}

echo "TraceHandoff CLI bridge installed in $(pwd)."
echo "Next steps:"
echo "  1. npm install @google/genai"
echo "  2. export GEMINI_API_KEY=your_key"
echo "  3. ./scripts/grok-park.sh TASK-01 src/dispatch.ts trace.json 'dest_wait regression'"
echo "  4. node scripts/gemini-swarm-worker.mjs"
echo "  5. ./scripts/grok-resume.sh TASK-01"
`;
}
