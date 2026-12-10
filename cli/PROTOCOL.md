# Grok Build ↔ Gemini Swarm CLI Handoff Protocol (v1.0.0)

## 1. Overview

This protocol defines the file-system and Git-branch contract allowing **Grok Build** to park failing supply-chain build/SLA tasks, hand them off with trace telemetry to a **3-agent Gemini specialist swarm** (`Trace` → `Root-Cause` → `Diff`), and consume minimal unified patches for compilation and commit.

---

## 2. Repository Directory Layout

```text
.tracehandoff.rc.json
.parked-tasks/
├── <TASK_ID>.json                  # Task envelope created by Grok Build
├── traces/
│   └── <TASK_ID>.trace             # Raw OpenTelemetry JSON or JSONL supply-chain log
├── handoffs/
│   ├── <TASK_ID>.handoff.json      # Structured swarm diagnosis + patch metadata
│   └── <TASK_ID>.patch             # Minimal unified git diff
└── archive/                        # Optional post-merge history
```

---

## 3. State Machine & Ownership

| State | Written By | Next Actor | Transition Condition |
| :--- | :--- | :--- | :--- |
| `parked` | Grok Build (`grok-park.sh`) | Gemini Swarm | Task committed to `parked/<TASK_ID>` with trace attachment |
| `diagnosing` | Gemini Swarm (`gemini-swarm-worker.mjs`) | Gemini Swarm | Swarm acquires task and runs `trace-diff-parser.mjs` |
| `ready_for_grok` | Gemini Swarm | Grok Build | `.handoff.json` and `.patch` written within `maxDiffLines` |
| `compiled` | Grok Build (`grok-resume.sh`) | Complete | `git apply --check`, `git apply`, `compileCommand`, and `git commit` pass |

---

## 4. Payload Contracts

### 4.1 Parked Task Envelope (`.parked-tasks/<TASK_ID>.json`)

```json
{
  "schemaVersion": "1.0.0",
  "id": "TASK-SC-401",
  "status": "parked",
  "repoBranch": "parked/TASK-SC-401",
  "targetBranch": "main",
  "targetFile": "src/dispatch/dockAllocator.ts",
  "compileCmd": "npm run build && npm test -- dockAllocator",
  "parkedReason": "Destination wait SLA exceeded 1200ms threshold (4820ms observed)",
  "tracePath": ".parked-tasks/traces/TASK-SC-401.trace",
  "expectedDestWaitMs": 650,
  "expectedDestWeightKg": 1200,
  "createdAt": "2026-12-10T14:00:00Z"
}
```

### 4.2 Handoff Response (`.parked-tasks/handoffs/<TASK_ID>.handoff.json`)

```json
{
  "schemaVersion": "1.0.0",
  "taskId": "TASK-SC-401",
  "status": "ready_for_grok",
  "generatedAt": "2026-12-10T14:01:12Z",
  "diagnosis": {
    "destWaitDeltaMs": 4170,
    "destWeightDeltaKg": 0,
    "bottleneckStage": "dock-allocator/assignDestinationDock",
    "anomalousHopIds": ["sp-1003"],
    "implicatedSymbol": "assignDestinationDock",
    "implicatedLines": "L15-L18",
    "mechanism": "Sequential 180ms remote sensor polling inside loop.",
    "minimalChangeGuardrail": "Poll dock sensors in parallel or filter facility before awaiting."
  },
  "patch": {
    "targetFile": "src/dispatch/dockAllocator.ts",
    "patchPath": ".parked-tasks/handoffs/TASK-SC-401.patch",
    "linesChanged": 4,
    "withinBudget": true,
    "commitMessage": "fix(dispatch): filter facility slots before dock sensor await",
    "compileCommand": "npm run build && npm test -- dockAllocator"
  }
}
```

---

## 5. Minimal-Diff & Compilation Safety Gates

1. **Deterministic Pre-Parsing**: `trace-diff-parser.mjs` extracts `destWaitDeltaMs` and `destWeightDeltaKg` before invoking the LLM so Stage 1 operates on verified telemetry.
2. **Line-Budget Enforcement**: `validateMinimalDiff()` verifies `---`/`+++`/`@@` headers and ensures `linesChanged <= maxDiffLines`.
3. **Zero-Destructive Apply Gate**: `grok-resume.sh` must run `git apply --check` before modifying the working tree and execute `compileCommand` before committing.
