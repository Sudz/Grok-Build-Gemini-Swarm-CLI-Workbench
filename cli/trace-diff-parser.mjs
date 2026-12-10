#!/usr/bin/env node
/**
 * Supply-Chain CLI Utility Module: trace-diff-parser.mjs
 *
 * Parses OpenTelemetry JSON and JSONL supply-chain trace files, computes
 * destination wait (ms) and destination weight (kg) differences against SLA/manifest
 * baselines, isolates anomalous hops, and validates minimal unified diffs for
 * Grok Build commits.
 */

import fs from 'node:fs';
import path from 'node:path';

/**
 * Detect whether raw trace text is OpenTelemetry JSON or JSONL/JSON event logs.
 * @param {string} raw
 * @returns {'otel' | 'jsonl'}
 */
export function detectTraceFormat(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 'jsonl';
  try {
    const parsed = JSON.parse(trimmed);
    if (
      parsed &&
      typeof parsed === 'object' &&
      (Array.isArray(parsed.resourceSpans) ||
        Array.isArray(parsed.spans) ||
        Array.isArray(parsed.data))
    ) {
      return 'otel';
    }
  } catch {
    // Fall through to JSONL
  }
  return 'jsonl';
}

function readOtelAttr(attrs, key) {
  if (!attrs) return undefined;
  if (Array.isArray(attrs)) {
    const found = attrs.find((a) => a && a.key === key);
    if (!found || !found.value) return undefined;
    if (typeof found.value.stringValue === 'string') return found.value.stringValue;
    if (typeof found.value.intValue === 'number') return found.value.intValue;
    if (typeof found.value.intValue === 'string') return Number(found.value.intValue);
    if (typeof found.value.doubleValue === 'number') return found.value.doubleValue;
    if (typeof found.value.boolValue === 'boolean') return found.value.boolValue;
    return undefined;
  }
  const val = attrs[key];
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  return undefined;
}

function firstNumeric(candidates, fallback = 0) {
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c)) return c;
    if (typeof c === 'string' && c.trim() !== '' && Number.isFinite(Number(c))) {
      return Number(c);
    }
  }
  return fallback;
}

function normalizeAttributes(attrs) {
  const out = {};
  if (!attrs) return out;
  if (Array.isArray(attrs)) {
    for (const entry of attrs) {
      if (entry && entry.key) {
        const val = readOtelAttr(attrs, entry.key);
        if (val !== undefined) out[entry.key] = val;
      }
    }
    return out;
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Parse raw trace text (OTel JSON or JSONL) into normalized supply-chain hops
 * with destination wait (ms) and destination weight (kg) metrics.
 *
 * @param {string} raw
 * @param {{ fallbackExpectedWaitMs?: number, fallbackExpectedWeightKg?: number }} [options]
 */
export function parseSupplyChainTrace(raw, options = {}) {
  const fallbackExpectedWaitMs = options.fallbackExpectedWaitMs ?? 500;
  const fallbackExpectedWeightKg = options.fallbackExpectedWeightKg ?? 0;
  const trimmed = String(raw || '').trim();

  if (!trimmed) {
    return { format: 'jsonl', hops: [], error: 'Trace payload is empty.' };
  }

  const format = detectTraceFormat(trimmed);

  if (format === 'otel') {
    try {
      const parsed = JSON.parse(trimmed);
      const rawSpans = [];

      if (Array.isArray(parsed.spans)) {
        rawSpans.push(...parsed.spans);
      } else if (Array.isArray(parsed.resourceSpans)) {
        for (const rs of parsed.resourceSpans) {
          const scopeSpans = rs.scopeSpans ?? rs.instrumentationLibrarySpans ?? [];
          for (const ss of scopeSpans) {
            if (Array.isArray(ss.spans)) rawSpans.push(...ss.spans);
          }
        }
      } else if (Array.isArray(parsed.data)) {
        for (const item of parsed.data) {
          if (Array.isArray(item.spans)) rawSpans.push(...item.spans);
        }
      }

      if (rawSpans.length === 0) {
        return { format: 'otel', hops: [], error: 'No OpenTelemetry spans found.' };
      }

      const startTimes = rawSpans.map((s) =>
        typeof s.startTimeMs === 'number'
          ? s.startTimeMs
          : s.startTimeUnixNano !== undefined
            ? Number(s.startTimeUnixNano) / 1_000_000
            : 0
      );
      const minStart = Math.min(...startTimes);

      const hops = rawSpans.map((s, idx) => {
        const attrs = s.attributes;
        const durationMs =
          typeof s.durationMs === 'number'
            ? s.durationMs
            : s.endTimeUnixNano !== undefined && s.startTimeUnixNano !== undefined
              ? Math.max(0, Math.round((Number(s.endTimeUnixNano) - Number(s.startTimeUnixNano)) / 1_000_000))
              : firstNumeric([readOtelAttr(attrs, 'duration_ms')], 0);

        const destWaitMs = firstNumeric(
          [
            readOtelAttr(attrs, 'supplychain.dest_wait_ms'),
            readOtelAttr(attrs, 'dest_wait_ms'),
            readOtelAttr(attrs, 'destWaitMs'),
          ],
          Math.round(durationMs * 0.4)
        );
        const expectedDestWaitMs = firstNumeric(
          [
            readOtelAttr(attrs, 'supplychain.expected_dest_wait_ms'),
            readOtelAttr(attrs, 'expected_dest_wait_ms'),
            readOtelAttr(attrs, 'sla_dest_wait_ms'),
          ],
          fallbackExpectedWaitMs
        );

        const expectedDestWeightKg = firstNumeric(
          [
            readOtelAttr(attrs, 'supplychain.expected_dest_weight_kg'),
            readOtelAttr(attrs, 'expected_dest_weight_kg'),
            readOtelAttr(attrs, 'manifest_weight_kg'),
            readOtelAttr(attrs, 'expected_weight_kg'),
          ],
          fallbackExpectedWeightKg
        );
        const destWeightKg = firstNumeric(
          [
            readOtelAttr(attrs, 'supplychain.dest_weight_kg'),
            readOtelAttr(attrs, 'dest_weight_kg'),
            readOtelAttr(attrs, 'actual_weight_kg'),
            readOtelAttr(attrs, 'destWeightKg'),
          ],
          expectedDestWeightKg
        );

        const waitRatio = expectedDestWaitMs > 0 ? destWaitMs / expectedDestWaitMs : 1;
        const weightDiffKg = Number((destWeightKg - expectedDestWeightKg).toFixed(3));
        const weightMismatch =
          expectedDestWeightKg > 0 && Math.abs(weightDiffKg) / expectedDestWeightKg > 0.02;

        const statusCode = s.status?.code ?? s.status;
        let status = 'ok';
        if (statusCode === 'ERROR' || statusCode === 2 || waitRatio >= 2.5 || weightMismatch) {
          status = 'error';
        } else if (waitRatio >= 1.35 || Math.abs(weightDiffKg) > 0) {
          status = 'warn';
        }

        return {
          id: String(s.spanId ?? `span-${idx + 1}`),
          parentId: s.parentSpanId ? String(s.parentSpanId) : undefined,
          service: String(
            s.serviceName ??
              readOtelAttr(attrs, 'service.name') ??
              readOtelAttr(attrs, 'service') ??
              'supply-chain-svc'
          ),
          operation: String(s.name ?? s.operationName ?? `operation-${idx + 1}`),
          facility: String(
            readOtelAttr(attrs, 'supplychain.facility') ?? readOtelAttr(attrs, 'facility') ?? ''
          ) || undefined,
          startOffsetMs: Math.max(0, Math.round(startTimes[idx] - minStart)),
          durationMs: Math.max(0, Math.round(durationMs)),
          destWaitMs: Math.round(destWaitMs),
          expectedDestWaitMs: Math.round(expectedDestWaitMs),
          destWaitDeltaMs: Math.round(destWaitMs - expectedDestWaitMs),
          destWeightKg,
          expectedDestWeightKg,
          destWeightDeltaKg: weightDiffKg,
          status,
          attributes: normalizeAttributes(attrs),
        };
      });

      return { format: 'otel', hops, error: null };
    } catch (err) {
      return {
        format: 'otel',
        hops: [],
        error: err instanceof Error ? err.message : 'Invalid OpenTelemetry JSON.',
      };
    }
  }

  try {
    let records = [];
    if (trimmed.startsWith('[')) {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) records = arr.filter((r) => r && typeof r === 'object');
    } else {
      records = trimmed
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    }

    if (records.length === 0) {
      return { format: 'jsonl', hops: [], error: 'No JSONL event records found.' };
    }

    const baseTs = records[0].ts ? Date.parse(String(records[0].ts)) : Number(records[0].timestampMs ?? 0);

    const hops = records.map((rec, idx) => {
      const tsMs = rec.ts ? Date.parse(String(rec.ts)) : Number(rec.timestampMs ?? baseTs + idx * 100);
      const startOffsetMs =
        Number.isFinite(tsMs) && Number.isFinite(baseTs) ? Math.max(0, tsMs - baseTs) : idx * 100;

      const durationMs = firstNumeric([rec.duration_ms, rec.durationMs], 0);
      const destWaitMs = firstNumeric([rec.dest_wait_ms, rec.destWaitMs], 0);
      const expectedDestWaitMs = firstNumeric(
        [rec.expected_dest_wait_ms, rec.expectedDestWaitMs, rec.sla_dest_wait_ms],
        fallbackExpectedWaitMs
      );

      const expectedDestWeightKg = firstNumeric(
        [rec.expected_dest_weight_kg, rec.manifest_weight_kg, rec.expected_weight_kg],
        fallbackExpectedWeightKg
      );
      const destWeightKg = firstNumeric(
        [rec.dest_weight_kg, rec.actual_weight_kg, rec.destWeightKg],
        expectedDestWeightKg
      );

      const waitRatio = expectedDestWaitMs > 0 ? destWaitMs / expectedDestWaitMs : 1;
      const weightDiffKg = Number((destWeightKg - expectedDestWeightKg).toFixed(3));
      const weightMismatch =
        expectedDestWeightKg > 0 && Math.abs(weightDiffKg) / expectedDestWeightKg > 0.02;

      const level = String(rec.level ?? rec.status ?? 'ok').toLowerCase();
      let status = 'ok';
      if (level === 'error' || level === 'fail' || waitRatio >= 2.5 || weightMismatch) {
        status = 'error';
      } else if (level === 'warn' || waitRatio >= 1.35 || Math.abs(weightDiffKg) > 0) {
        status = 'warn';
      }

      return {
        id: String(rec.event_id ?? rec.id ?? `evt-${idx + 1}`),
        service: String(rec.service ?? rec.component ?? 'routing-worker'),
        operation: String(rec.stage ?? rec.event ?? rec.operation ?? `step-${idx + 1}`),
        facility: rec.facility ? String(rec.facility) : undefined,
        startOffsetMs: Math.round(startOffsetMs),
        durationMs: Math.round(durationMs),
        destWaitMs: Math.round(destWaitMs),
        expectedDestWaitMs: Math.round(expectedDestWaitMs),
        destWaitDeltaMs: Math.round(destWaitMs - expectedDestWaitMs),
        destWeightKg,
        expectedDestWeightKg,
        destWeightDeltaKg: weightDiffKg,
        status,
        attributes: normalizeAttributes(rec),
      };
    });

    return { format: 'jsonl', hops, error: null };
  } catch (err) {
    return {
      format: 'jsonl',
      hops: [],
      error: err instanceof Error ? err.message : 'Unable to parse JSONL trace lines.',
    };
  }
}

/**
 * Isolate the worst destination wait and destination weight anomalies from normalized hops,
 * producing a compact context envelope for the Gemini swarm so it targets the smallest fix.
 */
export function isolateSwarmErrorContext(hops, taskMeta = {}) {
  if (!Array.isArray(hops) || hops.length === 0) {
    return {
      totalHops: 0,
      anomalousHopIds: [],
      peakWaitHop: null,
      peakWeightHop: null,
      summary: {
        expectedDestWaitMs: taskMeta.expectedDestWaitMs ?? 0,
        actualDestWaitMs: taskMeta.actualDestWaitMs ?? 0,
        destWaitDeltaMs: 0,
        expectedDestWeightKg: taskMeta.expectedDestWeightKg ?? 0,
        actualDestWeightKg: taskMeta.actualDestWeightKg ?? 0,
        destWeightDeltaKg: 0,
      },
    };
  }

  const peakWaitHop = hops.reduce(
    (best, h) => (h.destWaitDeltaMs > best.destWaitDeltaMs ? h : best),
    hops[0]
  );
  const peakWeightHop = hops.reduce(
    (best, h) =>
      Math.abs(h.destWeightDeltaKg) > Math.abs(best.destWeightDeltaKg) ? h : best,
    hops[0]
  );

  const anomalousHops = hops.filter((h) => h.status === 'error' || h.status === 'warn');

  return {
    totalHops: hops.length,
    anomalousHopIds: anomalousHops.map((h) => h.id),
    peakWaitHop,
    peakWeightHop,
    anomalousHops,
    summary: {
      expectedDestWaitMs: peakWaitHop.expectedDestWaitMs,
      actualDestWaitMs: peakWaitHop.destWaitMs,
      destWaitDeltaMs: peakWaitHop.destWaitDeltaMs,
      expectedDestWeightKg: peakWeightHop.expectedDestWeightKg,
      actualDestWeightKg: peakWeightHop.destWeightKg,
      destWeightDeltaKg: peakWeightHop.destWeightDeltaKg,
    },
  };
}

/**
 * Count changed lines in a unified diff (excluding file/hunk headers) and verify
 * it complies with the maxDiffLines budget for Grok Build commits.
 *
 * @param {string} unifiedDiff
 * @param {number} [maxDiffLines=12]
 */
export function validateMinimalDiff(unifiedDiff, maxDiffLines = 12) {
  const lines = String(unifiedDiff || '').split('\n');
  const hasFileHeaders =
    lines.some((l) => l.startsWith('--- ')) && lines.some((l) => l.startsWith('+++ '));
  const hasHunk = lines.some((l) => /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(l));

  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) added += 1;
    else if (line.startsWith('-')) removed += 1;
  }
  const linesChanged = added + removed;

  return {
    validFormat: hasFileHeaders && hasHunk,
    withinBudget: linesChanged > 0 && linesChanged <= maxDiffLines,
    added,
    removed,
    linesChanged,
    maxDiffLines,
  };
}

// Direct CLI execution mode: node cli/trace-diff-parser.mjs --trace <path>
const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMainModule) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const tracePath = getArg('--trace');
  if (!tracePath) {
    console.error(
      'Usage: node cli/trace-diff-parser.mjs --trace <file> [--expected-wait 500] [--expected-weight 0]'
    );
    process.exit(1);
  }

  const raw = fs.readFileSync(tracePath, 'utf8');
  const parsed = parseSupplyChainTrace(raw, {
    fallbackExpectedWaitMs: Number(getArg('--expected-wait') ?? 500),
    fallbackExpectedWeightKg: Number(getArg('--expected-weight') ?? 0),
  });

  if (parsed.error) {
    console.error(`Parse error: ${parsed.error}`);
    process.exit(2);
  }

  const context = isolateSwarmErrorContext(parsed.hops);
  console.log(JSON.stringify({ format: parsed.format, ...context }, null, 2));
}
