import type { NormalizedTraceHop, TraceFormat } from '../types.ts';

export function detectTraceFormat(raw: string): TraceFormat {
  const trimmed = raw.trim();
  if (!trimmed) return 'jsonl';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (
      Array.isArray(parsed.resourceSpans) ||
      Array.isArray(parsed.spans) ||
      Array.isArray(parsed.data)
    ) {
      return 'otel';
    }
  } catch {
    // Fall through to JSONL check
  }
  return 'jsonl';
}

function getAttr(
  attrs: Record<string, unknown> | Array<{ key: string; value: Record<string, unknown> }> | undefined,
  key: string
): string | number | boolean | undefined {
  if (!attrs) return undefined;
  if (Array.isArray(attrs)) {
    const found = attrs.find((a) => a.key === key);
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

function normalizeAttrMap(
  attrs: Record<string, unknown> | Array<{ key: string; value: Record<string, unknown> }> | undefined
): Record<string, string | number | boolean> {
  const result: Record<string, string | number | boolean> = {};
  if (!attrs) return result;
  if (Array.isArray(attrs)) {
    for (const item of attrs) {
      const val = getAttr(attrs, item.key);
      if (val !== undefined) {
        result[item.key] = val;
      }
    }
    return result;
  }
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      result[k] = v;
    }
  }
  return result;
}

export function parseTraceToHops(
  raw: string,
  fallbackExpectedMs = 500
): { format: TraceFormat; hops: NormalizedTraceHop[]; parseError?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { format: 'jsonl', hops: [], parseError: 'Trace payload is empty.' };
  }

  const format = detectTraceFormat(trimmed);

  if (format === 'otel') {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const rawSpans: Array<Record<string, unknown>> = [];

      if (Array.isArray(parsed.spans)) {
        for (const s of parsed.spans) {
          if (s && typeof s === 'object') rawSpans.push(s as Record<string, unknown>);
        }
      } else if (Array.isArray(parsed.resourceSpans)) {
        for (const rs of parsed.resourceSpans as Array<Record<string, unknown>>) {
          const scopeSpans = (rs.scopeSpans ?? rs.instrumentationLibrarySpans ?? []) as Array<
            Record<string, unknown>
          >;
          for (const ss of scopeSpans) {
            const spans = (ss.spans ?? []) as Array<Record<string, unknown>>;
            for (const s of spans) rawSpans.push(s);
          }
        }
      } else if (Array.isArray(parsed.data)) {
        for (const item of parsed.data as Array<Record<string, unknown>>) {
          if (Array.isArray(item.spans)) {
            for (const s of item.spans as Array<Record<string, unknown>>) rawSpans.push(s);
          }
        }
      }

      if (rawSpans.length === 0) {
        return {
          format: 'otel',
          hops: [],
          parseError: 'No OpenTelemetry spans found in trace payload.',
        };
      }

      const startTimes = rawSpans.map((s) =>
        typeof s.startTimeMs === 'number'
          ? s.startTimeMs
          : typeof s.startTimeUnixNano === 'string' || typeof s.startTimeUnixNano === 'number'
            ? Number(s.startTimeUnixNano) / 1_000_000
            : 0
      );
      const minStart = Math.min(...startTimes);

      const hops: NormalizedTraceHop[] = rawSpans.map((s, idx) => {
        const attrs = s.attributes as
          | Record<string, unknown>
          | Array<{ key: string; value: Record<string, unknown> }>
          | undefined;
        const startMs = startTimes[idx] - minStart;
        const durationMs =
          typeof s.durationMs === 'number'
            ? s.durationMs
            : typeof s.endTimeUnixNano !== 'undefined' && typeof s.startTimeUnixNano !== 'undefined'
              ? Math.max(
                  0,
                  Math.round((Number(s.endTimeUnixNano) - Number(s.startTimeUnixNano)) / 1_000_000)
                )
              : Number(getAttr(attrs, 'duration_ms') ?? 0);

        const destWaitRaw =
          getAttr(attrs, 'supplychain.dest_wait_ms') ??
          getAttr(attrs, 'dest_wait_ms') ??
          getAttr(attrs, 'destWaitMs');
        const expectedWaitRaw =
          getAttr(attrs, 'supplychain.expected_dest_wait_ms') ??
          getAttr(attrs, 'expected_dest_wait_ms') ??
          getAttr(attrs, 'sla_dest_wait_ms');

        const destWaitMs = typeof destWaitRaw === 'number' ? destWaitRaw : Math.round(durationMs * 0.4);
        const expectedDestWaitMs =
          typeof expectedWaitRaw === 'number' ? expectedWaitRaw : fallbackExpectedMs;

        const expectedWeightRaw =
          getAttr(attrs, 'supplychain.expected_dest_weight_kg') ??
          getAttr(attrs, 'expected_dest_weight_kg') ??
          getAttr(attrs, 'manifest_weight_kg');
        const actualWeightRaw =
          getAttr(attrs, 'supplychain.dest_weight_kg') ??
          getAttr(attrs, 'dest_weight_kg') ??
          getAttr(attrs, 'actual_weight_kg');
        const expectedDestWeightKg =
          typeof expectedWeightRaw === 'number' ? expectedWeightRaw : undefined;
        const destWeightKg =
          typeof actualWeightRaw === 'number' ? actualWeightRaw : expectedDestWeightKg;
        const destWeightDeltaKg =
          destWeightKg !== undefined && expectedDestWeightKg !== undefined
            ? Number((destWeightKg - expectedDestWeightKg).toFixed(2))
            : undefined;

        const ratio = expectedDestWaitMs > 0 ? destWaitMs / expectedDestWaitMs : 1;
        const weightMismatch =
          expectedDestWeightKg !== undefined &&
          expectedDestWeightKg > 0 &&
          destWeightDeltaKg !== undefined &&
          Math.abs(destWeightDeltaKg) / expectedDestWeightKg > 0.02;
        const statusCode =
          (s.status as { code?: string | number } | undefined)?.code ?? s.status;
        let status: 'ok' | 'warn' | 'error' = 'ok';
        if (statusCode === 'ERROR' || statusCode === 2 || ratio >= 2.5 || weightMismatch) {
          status = 'error';
        } else if (ratio >= 1.35 || (destWeightDeltaKg !== undefined && Math.abs(destWeightDeltaKg) > 0)) {
          status = 'warn';
        }

        return {
          id: String(s.spanId ?? `span-${idx + 1}`),
          parentId: s.parentSpanId ? String(s.parentSpanId) : undefined,
          service: String(
            s.serviceName ??
              getAttr(attrs, 'service.name') ??
              getAttr(attrs, 'service') ??
              'supply-chain-svc'
          ),
          operation: String(s.name ?? s.operationName ?? `operation-${idx + 1}`),
          facility: String(
            getAttr(attrs, 'supplychain.facility') ?? getAttr(attrs, 'facility') ?? ''
          ) || undefined,
          startOffsetMs: Math.max(0, Math.round(startMs)),
          durationMs: Math.max(0, Math.round(durationMs)),
          destWaitMs: Math.round(destWaitMs),
          expectedDestWaitMs: Math.round(expectedDestWaitMs),
          destWeightKg,
          expectedDestWeightKg,
          destWeightDeltaKg,
          status,
          attributes: normalizeAttrMap(attrs),
        };
      });

      return { format: 'otel', hops };
    } catch (err) {
      return {
        format: 'otel',
        hops: [],
        parseError: err instanceof Error ? err.message : 'Invalid OpenTelemetry JSON.',
      };
    }
  }

  // Parse JSONL or JSON array of supply-chain events
  try {
    let records: Array<Record<string, unknown>> = [];
    if (trimmed.startsWith('[')) {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) {
        records = arr.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'));
      }
    } else {
      const lines = trimmed
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      records = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    }

    if (records.length === 0) {
      return { format: 'jsonl', hops: [], parseError: 'No JSONL event records found.' };
    }

    const baseTs = records[0].ts
      ? Date.parse(String(records[0].ts))
      : Number(records[0].timestampMs ?? 0);

    const hops: NormalizedTraceHop[] = records.map((rec, idx) => {
      const tsMs = rec.ts
        ? Date.parse(String(rec.ts))
        : Number(rec.timestampMs ?? baseTs + idx * 100);
      const startOffsetMs = Number.isFinite(tsMs) && Number.isFinite(baseTs) ? Math.max(0, tsMs - baseTs) : idx * 100;
      const durationMs = Number(rec.duration_ms ?? rec.durationMs ?? 0);
      const destWaitMs = Number(rec.dest_wait_ms ?? rec.destWaitMs ?? 0);
      const expectedDestWaitMs = Number(
        rec.expected_dest_wait_ms ?? rec.expectedDestWaitMs ?? fallbackExpectedMs
      );
      const expectedWeightRaw =
        rec.expected_dest_weight_kg ?? rec.manifest_weight_kg ?? rec.expected_weight_kg;
      const actualWeightRaw =
        rec.dest_weight_kg ?? rec.actual_weight_kg ?? rec.destWeightKg;
      const expectedDestWeightKg =
        typeof expectedWeightRaw === 'number' ? expectedWeightRaw : undefined;
      const destWeightKg =
        typeof actualWeightRaw === 'number' ? actualWeightRaw : expectedDestWeightKg;
      const destWeightDeltaKg =
        destWeightKg !== undefined && expectedDestWeightKg !== undefined
          ? Number((destWeightKg - expectedDestWeightKg).toFixed(2))
          : undefined;
      const weightMismatch =
        expectedDestWeightKg !== undefined &&
        expectedDestWeightKg > 0 &&
        destWeightDeltaKg !== undefined &&
        Math.abs(destWeightDeltaKg) / expectedDestWeightKg > 0.02;

      const level = String(rec.level ?? rec.status ?? 'ok').toLowerCase();
      let status: 'ok' | 'warn' | 'error' = 'ok';
      if (
        level === 'error' ||
        level === 'fail' ||
        weightMismatch ||
        (expectedDestWaitMs > 0 && destWaitMs >= expectedDestWaitMs * 2.5)
      ) {
        status = 'error';
      } else if (
        level === 'warn' ||
        (destWeightDeltaKg !== undefined && Math.abs(destWeightDeltaKg) > 0) ||
        (expectedDestWaitMs > 0 && destWaitMs >= expectedDestWaitMs * 1.35)
      ) {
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
        destWeightKg,
        expectedDestWeightKg,
        destWeightDeltaKg,
        status,
        attributes: normalizeAttrMap(rec),
      };
    });

    return { format: 'jsonl', hops };
  } catch (err) {
    return {
      format: 'jsonl',
      hops: [],
      parseError: err instanceof Error ? err.message : 'Unable to parse JSONL trace lines.',
    };
  }
}

export function summarizeDestWait(hops: NormalizedTraceHop[]): {
  expectedMs: number;
  actualMs: number;
  deltaMs: number;
} {
  if (hops.length === 0) {
    return { expectedMs: 0, actualMs: 0, deltaMs: 0 };
  }
  const peakHop = hops.reduce((max, h) => (h.destWaitMs > max.destWaitMs ? h : max), hops[0]);
  const expectedMs = peakHop.expectedDestWaitMs;
  const actualMs = peakHop.destWaitMs;
  return {
    expectedMs,
    actualMs,
    deltaMs: actualMs - expectedMs,
  };
}

export function validatePatchAndSimulateCompile(
  unifiedDiff: string,
  patchedSnippet: string,
  compileCmd: string,
  targetFile: string
): {
  appliedCleanly: boolean;
  commitHash: string;
  compileOutput: string[];
} {
  const hasDiffHeader =
    unifiedDiff.includes('---') &&
    unifiedDiff.includes('+++') &&
    unifiedDiff.includes('@@');
  const hasPatchedBody = patchedSnippet.trim().length > 0;
  const appliedCleanly = hasDiffHeader && hasPatchedBody;

  const shortHash = Math.abs(
    Array.from(patchedSnippet).reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7)
  )
    .toString(16)
    .slice(0, 7)
    .padStart(7, '0');

  if (!appliedCleanly) {
    return {
      appliedCleanly: false,
      commitHash: shortHash,
      compileOutput: [
        `$ git apply --check .parked-tasks/patch.diff`,
        `error: malformed unified diff hunk header for ${targetFile}`,
      ],
    };
  }

  return {
    appliedCleanly: true,
    commitHash: shortHash,
    compileOutput: [
      `$ git apply --check .parked-tasks/handoff.patch`,
      `Checking patch ${targetFile}... cleanly verified`,
      `$ git apply .parked-tasks/handoff.patch`,
      `$ ${compileCmd}`,
      `Compiling supply-chain module ${targetFile}...`,
      `0 errors, 0 warnings — target built cleanly`,
      `$ git commit -m "fix: resolve dest_wait regression (${shortHash})"`,
      `[parked-resume ${shortHash}] 1 file changed`,
    ],
  };
}
