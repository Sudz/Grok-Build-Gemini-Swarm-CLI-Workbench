# TraceHandoff — Grok Build & Gemini Swarm Supply-Chain CLI Workbench

An interactive workbench and standalone CLI toolkit bridging **Grok Build** parked tasks with a 3-agent **Gemini** specialist swarm (`Trace` → `Root-Cause` → `Diff`) over Git-tracked `.parked-tasks/` JSON handoffs.

## CLI Toolkit (`/cli`)

- `cli/trace-diff-parser.mjs`: Parses OpenTelemetry JSON and JSONL supply-chain trace files, computes destination wait (`dest_wait_ms`) and destination weight (`dest_weight_kg`) differences, isolates anomalous spans/events, and validates minimal unified diffs.
- `cli/grok-gemini-config.sh`: Configures `.tracehandoff.rc.json`, `.parked-tasks/` directories, and `scripts/grok-park.sh` + `scripts/grok-resume.sh`.
- `cli/gemini-swarm-worker.mjs`: Executes the sequential 3-agent Gemini swarm on parked tasks and emits `.handoff.json` + `.patch` files.
- `cli/PROTOCOL.md`: Formal state machine, directory layout, and JSON contract specification.

## Quick Start

```bash
npm install
export GEMINI_API_KEY="your-api-key"
npm run dev
```

## CLI Workflow Setup

```bash
chmod +x cli/grok-gemini-config.sh
./cli/grok-gemini-config.sh --init-git
```

## Publishing to GitHub

```bash
git init -b main
git add .
git commit -m "feat: add TraceHandoff workbench and Grok-Gemini CLI swarm kit"
gh repo create tracehandoff --public --source=. --remote=origin --push
```
