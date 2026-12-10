import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  DiffReport,
  NormalizedTraceHop,
  ParkedTask,
  RootCauseReport,
  TraceReport,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '4mb' }));

const MODEL_NAME = 'gemini-4-hydrogen';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Check your Settings > Secrets panel.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sendSseEvent(
  res: express.Response,
  event: string,
  payload: unknown
): void {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function parseJsonSafe<T>(raw: string | undefined, stageName: string): T {
  if (!raw) {
    throw new Error(`${stageName} returned an empty response.`);
  }
  try {
    return JSON.parse(raw.trim()) as T;
  } catch {
    throw new Error(`${stageName} returned invalid JSON output.`);
  }
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, model: MODEL_NAME });
});

app.post('/api/swarm/diagnose', async (req, res) => {
  const { task, normalizedHops, maxDiffLines = 12 } = req.body as {
    task?: ParkedTask;
    normalizedHops?: NormalizedTraceHop[];
    maxDiffLines?: number;
  };

  if (!task || !task.rawTrace || !task.sourceSnippet) {
    res.status(400).json({
      error: 'Parked task payload must include rawTrace and sourceSnippet.',
    });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  try {
    const ai = getGeminiClient();

    // -------------------------------------------------------------------------
    // STAGE 1: Trace Agent
    // -------------------------------------------------------------------------
    sendSseEvent(res, 'stage_start', { stage: 'trace' });
    const traceStart = Date.now();

    const tracePrompt = `You are Stage 1 (Trace Agent) in a 3-agent supply-chain debugging swarm.
Inspect the parked task metadata, normalized trace hops, and raw trace file below.
Your job is strictly to quantify the destination wait ("dest_wait") and destination weight ("dest_weight") differences between expected SLA/manifest baselines and actual observed values, identify anomalous span/event IDs, and pinpoint the bottleneck stage.

Parked Task ID: ${task.id}
Title: ${task.title}
Facility Route: ${task.facilityRoute}
Trace Format: ${task.traceFormat}
Baseline Expected Dest Wait (ms): ${task.expectedDestWaitMs}
Observed Actual Dest Wait (ms): ${task.actualDestWaitMs}

Normalized Trace Hops:
${JSON.stringify(normalizedHops ?? [], null, 2)}

Raw Trace Excerpt:
${task.rawTrace.slice(0, 12000)}`;

    const traceRes = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: tracePrompt,
      config: {
        systemInstruction:
          'You are a precision supply-chain telemetry parser. Output strict JSON matching the schema. Keep traceSummary concise (2-3 sentences) and grounded strictly in numbers from the trace.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            formatDetected: {
              type: Type.STRING,
              description: 'Either "jsonl" or "otel".',
            },
            expectedDestWaitMs: { type: Type.NUMBER },
            actualDestWaitMs: { type: Type.NUMBER },
            destWaitDeltaMs: { type: Type.NUMBER },
            destWeightDeltaKg: {
              type: Type.NUMBER,
              description: 'Observed minus expected destination weight in kg (0 if not present).',
            },
            bottleneckStage: {
              type: Type.STRING,
              description:
                'Service and operation name where the excess dest_wait or weight discrepancy occurs.',
            },
            anomalousHopIds: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            traceSummary: { type: Type.STRING },
          },
          required: [
            'formatDetected',
            'expectedDestWaitMs',
            'actualDestWaitMs',
            'destWaitDeltaMs',
            'destWeightDeltaKg',
            'bottleneckStage',
            'anomalousHopIds',
            'traceSummary',
          ],
        },
      },
    });

    const traceParsed = parseJsonSafe<Omit<TraceReport, 'agentDurationMs'>>(
      traceRes.text,
      'Trace Agent'
    );
    const traceReport: TraceReport = {
      ...traceParsed,
      formatDetected:
        traceParsed.formatDetected === 'otel' ? 'otel' : 'jsonl',
      agentDurationMs: Date.now() - traceStart,
    };

    sendSseEvent(res, 'stage_complete', {
      stage: 'trace',
      report: traceReport,
    });

    // -------------------------------------------------------------------------
    // STAGE 2: Root-Cause Agent
    // -------------------------------------------------------------------------
    sendSseEvent(res, 'stage_start', { stage: 'root_cause' });
    const rcStart = Date.now();

    const numberedSource = task.sourceSnippet
      .split('\n')
      .map((line, i) => `${i + 1}: ${line}`)
      .join('\n');

    const rootCausePrompt = `You are Stage 2 (Root-Cause Agent) in a 3-agent supply-chain debugging swarm.
Using Stage 1's Trace Report and the source file from Grok Build's parked task, determine the exact causal mechanism behind the dest_wait delta and define strict minimal-change guardrails so Stage 3 changes as few lines as possible.

Task ID: ${task.id}
Parked Reason: ${task.parkedReason}
Target File: ${task.targetFile}
Compile Command: ${task.compileCmd}

Stage 1 Trace Report:
${JSON.stringify(traceReport, null, 2)}

Numbered Source File (${task.targetFile}):
${numberedSource}`;

    const rcRes = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: rootCausePrompt,
      config: {
        systemInstruction:
          'You are a senior distributed-systems and supply-chain root-cause engineer. Attribute the exact symbol, line range, and mechanism causing the dest_wait regression, and forbid broad refactors.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            implicatedFile: { type: Type.STRING },
            implicatedSymbol: { type: Type.STRING },
            implicatedLines: {
              type: Type.STRING,
              description: 'Line range like "L14-L19".',
            },
            mechanism: { type: Type.STRING },
            minimalChangeGuardrail: { type: Type.STRING },
            rootCauseSummary: { type: Type.STRING },
          },
          required: [
            'implicatedFile',
            'implicatedSymbol',
            'implicatedLines',
            'mechanism',
            'minimalChangeGuardrail',
            'rootCauseSummary',
          ],
        },
      },
    });

    const rcParsed = parseJsonSafe<Omit<RootCauseReport, 'agentDurationMs'>>(
      rcRes.text,
      'Root-Cause Agent'
    );
    const rootCauseReport: RootCauseReport = {
      ...rcParsed,
      agentDurationMs: Date.now() - rcStart,
    };

    sendSseEvent(res, 'stage_complete', {
      stage: 'root_cause',
      report: rootCauseReport,
    });

    // -------------------------------------------------------------------------
    // STAGE 3: Diff Agent
    // -------------------------------------------------------------------------
    sendSseEvent(res, 'stage_start', { stage: 'diff' });
    const diffStart = Date.now();

    const diffPrompt = `You are Stage 3 (Diff Agent) in a 3-agent supply-chain debugging swarm.
Generate the SMALLEST POSSIBLE code change (target <= ${maxDiffLines} changed lines) to fix the root cause identified by Stage 2, plus the exact patched file content and a conventional commit message for Grok Build.

Task ID: ${task.id}
Repo Branch: ${task.repoBranch}
Target File: ${task.targetFile}
Compile Command: ${task.compileCmd}

Stage 1 Trace Report:
${JSON.stringify(traceReport, null, 2)}

Stage 2 Root-Cause Report:
${JSON.stringify(rootCauseReport, null, 2)}

Original File Content (${task.targetFile}):
${task.sourceSnippet}

Rules:
1. "unifiedDiff" must be a valid git unified diff starting with "--- a/${task.targetFile}" and "+++ b/${task.targetFile}" with accurate @@ hunk headers.
2. "patchedSnippet" must be the complete updated file content with the minimal fix applied.
3. "linesChanged" must equal the number of added + removed lines inside hunks (excluding --- / +++ / @@ headers). Keep it as small as possible.
4. Preserve all unrelated formatting, imports, and comments.`;

    const diffRes = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: diffPrompt,
      config: {
        systemInstruction:
          'You are a surgical patch-synthesis agent for Grok Build. Output valid JSON containing the minimal unified diff, full patched file content, and verification instructions.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            targetFile: { type: Type.STRING },
            unifiedDiff: { type: Type.STRING },
            linesChanged: { type: Type.INTEGER },
            patchedSnippet: { type: Type.STRING },
            commitMessage: { type: Type.STRING },
            verificationNotes: { type: Type.STRING },
          },
          required: [
            'targetFile',
            'unifiedDiff',
            'linesChanged',
            'patchedSnippet',
            'commitMessage',
            'verificationNotes',
          ],
        },
      },
    });

    const diffParsed = parseJsonSafe<
      Omit<DiffReport, 'handoffJson' | 'agentDurationMs'>
    >(diffRes.text, 'Diff Agent');

    const handoffPayload = {
      schemaVersion: '1.0.0',
      taskId: task.id,
      status: 'ready_for_grok',
      sourceBranch: task.repoBranch,
      generatedAt: new Date().toISOString(),
      swarmPipeline: ['trace-agent', 'root-cause-agent', 'diff-agent'],
      diagnosis: {
        destWaitDeltaMs: traceReport.destWaitDeltaMs,
        bottleneckStage: traceReport.bottleneckStage,
        anomalousHopIds: traceReport.anomalousHopIds,
        implicatedSymbol: rootCauseReport.implicatedSymbol,
        implicatedLines: rootCauseReport.implicatedLines,
        rootCauseSummary: rootCauseReport.rootCauseSummary,
      },
      patch: {
        targetFile: diffParsed.targetFile,
        linesChanged: diffParsed.linesChanged,
        commitMessage: diffParsed.commitMessage,
        compileCommand: task.compileCmd,
        unifiedDiff: diffParsed.unifiedDiff,
      },
    };

    const diffReport: DiffReport = {
      ...diffParsed,
      handoffJson: JSON.stringify(handoffPayload, null, 2),
      agentDurationMs: Date.now() - diffStart,
    };

    sendSseEvent(res, 'stage_complete', {
      stage: 'diff',
      report: diffReport,
    });

    sendSseEvent(res, 'done', {
      diagnosedAt: new Date().toISOString(),
      model: MODEL_NAME,
      traceReport,
      rootCauseReport,
      diffReport,
    });
    res.end();
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Unexpected error during Gemini swarm diagnosis.';
    sendSseEvent(res, 'error', { message });
    res.end();
  }
});

async function startServer(): Promise<void> {
  const port = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`TraceHandoff server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
