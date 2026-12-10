#!/usr/bin/env node
/**
 * Gemini 3-Agent Specialist Swarm Worker
 * Consumes parked tasks from .parked-tasks/, invokes trace-diff-parser.mjs to
 * compute destination wait & destination weight deltas, orchestrates
 * Trace -> Root-Cause -> Diff Gemini sub-agents, and writes structured handoffs.
 */

import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  isolateSwarmErrorContext,
  parseSupplyChainTrace,
  validateMinimalDiff,
} from './trace-diff-parser.mjs';

const configPath = path.resolve('.tracehandoff.rc.json');
const rc = fs.existsSync(configPath)
  ? JSON.parse(fs.readFileSync(configPath, 'utf8'))
  : {
      parkedDir: '.parked-tasks',
      model: 'gemini-4-hydrogen',
      maxDiffLines: 10,
    };

const PARK_DIR = rc.parkedDir || '.parked-tasks';
const HANDOFF_DIR = path.join(PARK_DIR, 'handoffs');
const MODEL = rc.model || 'gemini-4-hydrogen';
const MAX_DIFF_LINES = Number(rc.maxDiffLines || 10);

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('Error: GEMINI_API_KEY is not set.');
  process.exit(1);
}

const ai = new GoogleGenAI({ apiKey });

async function processParkedTask(taskFile) {
  const taskPath = path.join(PARK_DIR, taskFile);
  const task = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
  if (task.status !== 'parked') return;

  console.log(`[Swarm] Picking up parked task ${task.id} (${task.targetFile})...`);
  task.status = 'diagnosing';
  fs.writeFileSync(taskPath, JSON.stringify(task, null, 2), 'utf8');

  const rawTrace = fs.readFileSync(task.tracePath, 'utf8');
  const sourceCode = fs.readFileSync(task.targetFile, 'utf8');

  // Pre-parse trace via deterministic CLI utility module
  const parsed = parseSupplyChainTrace(rawTrace, {
    fallbackExpectedWaitMs: task.expectedDestWaitMs ?? 500,
    fallbackExpectedWeightKg: task.expectedDestWeightKg ?? 0,
  });
  if (parsed.error) {
    throw new Error(`Trace parse failed for ${task.id}: ${parsed.error}`);
  }
  const errorContext = isolateSwarmErrorContext(parsed.hops, task);

  // Stage 1: Trace Agent
  const traceRes = await ai.models.generateContent({
    model: MODEL,
    contents: `Analyze this normalized supply-chain error context (${parsed.format}):\n${JSON.stringify(errorContext, null, 2)}`,
    config: {
      systemInstruction:
        'Stage 1 Trace Agent: confirm destination wait (ms) and weight (kg) deltas and isolate the bottleneck stage.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          destWaitDeltaMs: { type: Type.NUMBER },
          destWeightDeltaKg: { type: Type.NUMBER },
          bottleneckStage: { type: Type.STRING },
          anomalousHopIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          traceSummary: { type: Type.STRING },
        },
        required: [
          'destWaitDeltaMs',
          'destWeightDeltaKg',
          'bottleneckStage',
          'anomalousHopIds',
          'traceSummary',
        ],
      },
    },
  });
  const traceReport = JSON.parse(traceRes.text);

  // Stage 2: Root-Cause Agent
  const numberedSource = sourceCode
    .split('\n')
    .map((l, idx) => `${idx + 1}: ${l}`)
    .join('\n');

  const rcRes = await ai.models.generateContent({
    model: MODEL,
    contents: `Trace Report:\n${JSON.stringify(traceReport, null, 2)}\n\nSource (${task.targetFile}):\n${numberedSource}`,
    config: {
      systemInstruction:
        'Stage 2 Root-Cause Agent: pinpoint the exact symbol and line range causing the delta and define a strict minimal-change guardrail.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          implicatedSymbol: { type: Type.STRING },
          implicatedLines: { type: Type.STRING },
          mechanism: { type: Type.STRING },
          minimalChangeGuardrail: { type: Type.STRING },
        },
        required: [
          'implicatedSymbol',
          'implicatedLines',
          'mechanism',
          'minimalChangeGuardrail',
        ],
      },
    },
  });
  const rootCauseReport = JSON.parse(rcRes.text);

  // Stage 3: Diff Agent
  const diffRes = await ai.models.generateContent({
    model: MODEL,
    contents: `Root Cause:\n${JSON.stringify(rootCauseReport, null, 2)}\n\nFile (${task.targetFile}):\n${sourceCode}\n\nKeep changed lines <= ${MAX_DIFF_LINES}.`,
    config: {
      systemInstruction:
        'Stage 3 Diff Agent: produce the smallest valid git unified diff and conventional commit message.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          unifiedDiff: { type: Type.STRING },
          commitMessage: { type: Type.STRING },
        },
        required: ['unifiedDiff', 'commitMessage'],
      },
    },
  });
  const diffReport = JSON.parse(diffRes.text);
  const diffAudit = validateMinimalDiff(diffReport.unifiedDiff, MAX_DIFF_LINES);

  if (!diffAudit.validFormat) {
    throw new Error(`Diff Agent emitted invalid unified diff for ${task.id}`);
  }

  fs.mkdirSync(HANDOFF_DIR, { recursive: true });
  const patchPath = path.join(HANDOFF_DIR, `${task.id}.patch`);
  fs.writeFileSync(patchPath, diffReport.unifiedDiff.trimEnd() + '\n', 'utf8');

  const handoff = {
    schemaVersion: '1.0.0',
    taskId: task.id,
    status: 'ready_for_grok',
    generatedAt: new Date().toISOString(),
    diagnosis: {
      ...traceReport,
      ...rootCauseReport,
    },
    patch: {
      targetFile: task.targetFile,
      patchPath,
      linesChanged: diffAudit.linesChanged,
      withinBudget: diffAudit.withinBudget,
      commitMessage: diffReport.commitMessage,
      compileCommand: task.compileCmd,
    },
  };

  const handoffPath = path.join(HANDOFF_DIR, `${task.id}.handoff.json`);
  fs.writeFileSync(handoffPath, JSON.stringify(handoff, null, 2), 'utf8');

  task.status = 'ready_for_grok';
  fs.writeFileSync(taskPath, JSON.stringify(task, null, 2), 'utf8');
  console.log(
    `[Swarm] Handoff ready -> ${handoffPath} (${diffAudit.linesChanged} changed lines)`
  );
}

if (!fs.existsSync(PARK_DIR)) {
  console.log(`No ${PARK_DIR} directory found. Run cli/grok-gemini-config.sh first.`);
  process.exit(0);
}

const taskFiles = fs
  .readdirSync(PARK_DIR)
  .filter((f) => f.endsWith('.json') && !f.endsWith('.handoff.json') && f !== 'handoff.schema.json');

for (const file of taskFiles) {
  await processParkedTask(file);
}
