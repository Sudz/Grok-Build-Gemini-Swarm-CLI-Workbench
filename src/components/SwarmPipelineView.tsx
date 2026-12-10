import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileDiff,
  GitBranch,
  Loader2,
  Play,
  SearchCode,
  Sparkles,
} from 'lucide-react';
import type {
  DiffReport,
  ParkedTask,
  RootCauseReport,
  SwarmDiagnosis,
  SwarmStageKey,
  TraceReport,
} from '../types.ts';
import { parseTraceToHops } from '../utils/traceParser.ts';
import { DestWaitChart } from './DestWaitChart.tsx';

interface SwarmPipelineViewProps {
  task: ParkedTask;
  maxDiffLines: number;
  onDiagnosisStart: (taskId: string) => void;
  onDiagnosisComplete: (taskId: string, diagnosis: SwarmDiagnosis) => void;
  onDiagnosisError: (taskId: string) => void;
  onGoToHandoff: () => void;
}

export function SwarmPipelineView({
  task,
  maxDiffLines,
  onDiagnosisStart,
  onDiagnosisComplete,
  onDiagnosisError,
  onGoToHandoff,
}: SwarmPipelineViewProps) {
  const [activeStage, setActiveStage] = useState<SwarmStageKey>('trace');
  const [runningStage, setRunningStage] = useState<SwarmStageKey | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showRawTrace, setShowRawTrace] = useState(false);

  // Partial streaming stage reports while pipeline executes
  const [liveTrace, setLiveTrace] = useState<TraceReport | null>(null);
  const [liveRootCause, setLiveRootCause] = useState<RootCauseReport | null>(null);
  const [liveDiff, setLiveDiff] = useState<DiffReport | null>(null);

  const parsedTrace = useMemo(
    () => parseTraceToHops(task.rawTrace, task.expectedDestWaitMs),
    [task.rawTrace, task.expectedDestWaitMs]
  );

  const traceReport = liveTrace ?? task.diagnosis?.traceReport ?? null;
  const rootCauseReport = liveRootCause ?? task.diagnosis?.rootCauseReport ?? null;
  const diffReport = liveDiff ?? task.diagnosis?.diffReport ?? null;

  const deltaMs =
    (traceReport?.actualDestWaitMs ?? task.actualDestWaitMs) -
    (traceReport?.expectedDestWaitMs ?? task.expectedDestWaitMs);

  const runSwarm = async () => {
    setErrorMsg(null);
    setLiveTrace(null);
    setLiveRootCause(null);
    setLiveDiff(null);
    setIsRunning(true);
    setRunningStage('trace');
    setActiveStage('trace');
    onDiagnosisStart(task.id);

    try {
      const response = await fetch('/api/swarm/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task,
          normalizedHops: parsedTrace.hops,
          maxDiffLines,
        }),
      });

      if (!response.ok || !response.body) {
        const fallback = await response.text();
        throw new Error(fallback || `Request failed with status ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          const eventLine = lines.find((l) => l.startsWith('event: '));
          const dataLine = lines.find((l) => l.startsWith('data: '));
          if (!eventLine || !dataLine) continue;

          const eventName = eventLine.slice(7).trim();
          const payload = JSON.parse(dataLine.slice(6));

          if (eventName === 'stage_start') {
            setRunningStage(payload.stage as SwarmStageKey);
            setActiveStage(payload.stage as SwarmStageKey);
          } else if (eventName === 'stage_complete') {
            if (payload.stage === 'trace') setLiveTrace(payload.report as TraceReport);
            if (payload.stage === 'root_cause')
              setLiveRootCause(payload.report as RootCauseReport);
            if (payload.stage === 'diff') setLiveDiff(payload.report as DiffReport);
          } else if (eventName === 'done') {
            onDiagnosisComplete(task.id, payload as SwarmDiagnosis);
            setRunningStage(null);
          } else if (eventName === 'error') {
            throw new Error(payload.message || 'Swarm diagnosis failed.');
          }
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Swarm request failed.';
      setErrorMsg(message);
      setRunningStage(null);
      onDiagnosisError(task.id);
    } finally {
      setIsRunning(false);
    }
  };

  const stages: Array<{
    key: SwarmStageKey;
    index: string;
    title: string;
    subtitle: string;
    done: boolean;
    durationMs?: number;
  }> = [
    {
      key: 'trace',
      index: '01',
      title: 'Trace Agent',
      subtitle: 'Parse spans & compute dest_wait delta',
      done: Boolean(traceReport),
      durationMs: traceReport?.agentDurationMs,
    },
    {
      key: 'root_cause',
      index: '02',
      title: 'Root-Cause Agent',
      subtitle: 'Pinpoint symbol & minimal guardrails',
      done: Boolean(rootCauseReport),
      durationMs: rootCauseReport?.agentDurationMs,
    },
    {
      key: 'diff',
      index: '03',
      title: 'Diff Agent',
      subtitle: 'Synthesize smallest patch & handoff JSON',
      done: Boolean(diffReport),
      durationMs: diffReport?.agentDurationMs,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
            <span>{task.id}</span>
            <span aria-hidden="true">·</span>
            <span>{task.facilityRoute}</span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1">
              <GitBranch className="w-3 h-3" />
              {task.repoBranch}
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {task.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
            {task.parkedReason}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {diffReport && (
            <button
              type="button"
              onClick={onGoToHandoff}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Review Handoff
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={isRunning}
            onClick={runSwarm}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isRunning ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Running Swarm...
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                {task.diagnosis ? 'Re-Run Swarm Diagnosis' : 'Run Swarm Diagnosis'}
              </>
            )}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2.5 px-4 py-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <div className="font-semibold">Swarm Pipeline Error</div>
            <div className="mt-0.5">{errorMsg}</div>
          </div>
        </div>
      )}

      {/* Flat dest_wait SLA comparison strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Expected Dest Wait</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {(traceReport?.expectedDestWaitMs ?? task.expectedDestWaitMs).toLocaleString()} ms
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Observed Dest Wait</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {(traceReport?.actualDestWaitMs ?? task.actualDestWaitMs).toLocaleString()} ms
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Dest Wait Delta</div>
          <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-red-700 dark:text-red-400">
            +{deltaMs.toLocaleString()} ms
          </div>
        </div>
        <div className="px-5 py-3.5">
          <div className="text-xs text-slate-500 dark:text-slate-400">Implicated File</div>
          <div className="mt-1 text-sm font-medium font-mono text-slate-900 dark:text-slate-100 truncate">
            {task.targetFile}
          </div>
        </div>
      </div>

      {/* 3-Agent Specialist Pipeline Selector */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800">
          {stages.map((st) => {
            const isSelected = activeStage === st.key;
            const isActiveRun = runningStage === st.key;

            return (
              <button
                key={st.key}
                type="button"
                onClick={() => setActiveStage(st.key)}
                className={`text-left px-5 py-4 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-50/70 dark:bg-blue-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {st.index}. {st.title}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {isActiveRun ? (
                      <span className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        Running
                      </span>
                    ) : st.done ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" />
                        {st.durationMs ? `${(st.durationMs / 1000).toFixed(1)}s` : 'Done'}
                      </span>
                    ) : (
                      'Pending'
                    )}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{st.subtitle}</p>
              </button>
            );
          })}
        </div>

        {/* Active Stage Inspector */}
        <div className="p-6">
          {activeStage === 'trace' && (
            <div className="space-y-4">
              {runningStage === 'trace' ? (
                <div className="space-y-3 animate-pulse">
                  <div className="h-4 w-1/3 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-12 w-full bg-slate-100 dark:bg-slate-800/60 rounded" />
                </div>
              ) : traceReport ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-400 font-mono">
                    <span>
                      Format: {traceReport.formatDetected === 'otel' ? 'OpenTelemetry' : 'JSONL'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Bottleneck: {traceReport.bottleneckStage}</span>
                    {typeof traceReport.destWeightDeltaKg === 'number' &&
                      traceReport.destWeightDeltaKg !== 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Weight Delta:{' '}
                            {traceReport.destWeightDeltaKg > 0
                              ? `+${traceReport.destWeightDeltaKg}`
                              : traceReport.destWeightDeltaKg}{' '}
                            kg
                          </span>
                        </>
                      )}
                    <span aria-hidden="true">·</span>
                    <span>Anomalous Hops: {traceReport.anomalousHopIds.join(', ') || 'None'}</span>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                    {traceReport.traceSummary}
                  </p>
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Run the swarm diagnosis above to parse normalized spans and isolate the exact <span className="font-mono">dest_wait</span> bottleneck.
                </div>
              )}
            </div>
          )}

          {activeStage === 'root_cause' && (
            <div>
              {runningStage === 'root_cause' ? (
                <div className="space-y-3 animate-pulse">
                  <div className="h-4 w-1/2 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-16 w-full bg-slate-100 dark:bg-slate-800/60 rounded" />
                </div>
              ) : rootCauseReport ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pb-4 border-b border-slate-200 dark:border-slate-800 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Implicated Symbol</div>
                      <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rootCauseReport.implicatedSymbol}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Line Range</div>
                      <div className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {rootCauseReport.implicatedFile} ({rootCauseReport.implicatedLines})
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Minimal-Change Guardrail</div>
                      <div className="mt-1 text-slate-800 dark:text-slate-200">
                        {rootCauseReport.minimalChangeGuardrail}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <SearchCode className="w-4 h-4 text-blue-600" />
                      Causal Mechanism
                    </div>
                    <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {rootCauseReport.mechanism}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Root-Cause Agent runs after Trace Agent finishes to map the wait delta onto <span className="font-mono">{task.targetFile}</span>.
                </div>
              )}
            </div>
          )}

          {activeStage === 'diff' && (
            <div>
              {runningStage === 'diff' ? (
                <div className="space-y-3 animate-pulse">
                  <div className="h-4 w-1/3 bg-slate-200 dark:bg-slate-800 rounded" />
                  <div className="h-28 w-full bg-slate-100 dark:bg-slate-800/60 rounded" />
                </div>
              ) : diffReport ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-mono text-slate-700 dark:text-slate-300">
                      <FileDiff className="w-4 h-4 text-blue-600" />
                      <span>{diffReport.targetFile}</span>
                      <span aria-hidden="true">·</span>
                      <span>{diffReport.linesChanged} lines changed</span>
                    </div>
                    <span className="font-mono text-slate-600 dark:text-slate-400">
                      Commit: {diffReport.commitMessage}
                    </span>
                  </div>
                  <pre className="p-4 text-xs font-mono bg-slate-950 text-slate-100 rounded-md overflow-x-auto leading-relaxed">
                    {diffReport.unifiedDiff.split('\n').map((line, i) => {
                      let cls = 'text-slate-300';
                      if (line.startsWith('+') && !line.startsWith('+++')) {
                        cls = 'text-emerald-400 bg-emerald-950/50 block';
                      } else if (line.startsWith('-') && !line.startsWith('---')) {
                        cls = 'text-red-400 bg-red-950/50 block';
                      } else if (line.startsWith('@@')) {
                        cls = 'text-sky-400 block';
                      }
                      return (
                        <span key={i} className={cls}>
                          {line}
                          {'\n'}
                        </span>
                      );
                    })}
                  </pre>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {diffReport.verificationNotes}
                  </p>
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Diff Agent synthesizes the smallest valid unified patch (max {maxDiffLines} lines) and builds the JSON handoff for Grok Build.
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Expected vs Actual Destination Wait Visualization */}
      <DestWaitChart
        hops={parsedTrace.hops}
        anomalousHopIds={traceReport?.anomalousHopIds}
      />

      {/* Normalized Trace Hops Table + Raw Toggle */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Supply-Chain Trace Breakdown
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Normalized {parsedTrace.format === 'otel' ? 'OpenTelemetry spans' : 'JSONL events'} showing per-hop <span className="font-mono">dest_wait</span> against SLA.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowRawTrace((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {showRawTrace ? 'View Normalized Table' : 'View Raw Trace'}
          </button>
        </div>

        {showRawTrace ? (
          <pre className="p-5 text-xs font-mono bg-slate-950 text-slate-200 overflow-x-auto max-h-80 leading-relaxed">
            {task.rawTrace}
          </pre>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">Hop ID</th>
                  <th className="py-2.5 px-4">Service / Operation</th>
                  <th className="py-2.5 px-4">Facility</th>
                  <th className="py-2.5 px-4 text-right">Duration</th>
                  <th className="py-2.5 px-4 text-right">Expected Wait</th>
                  <th className="py-2.5 px-4 text-right">Actual Dest Wait</th>
                  <th className="py-2.5 px-4 text-right">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {parsedTrace.hops.map((hop) => {
                  const hopDelta = hop.destWaitMs - hop.expectedDestWaitMs;
                  const isAnomalous =
                    traceReport?.anomalousHopIds.includes(hop.id) || hop.status === 'error';
                  return (
                    <tr
                      key={hop.id}
                      className={`h-10 ${
                        isAnomalous ? 'bg-red-50/50 dark:bg-red-950/20' : ''
                      }`}
                    >
                      <td className="py-2 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {hop.id}
                      </td>
                      <td className="py-2 px-4">
                        <span className="font-medium text-slate-900 dark:text-slate-100">
                          {hop.service}
                        </span>
                        <span className="text-slate-400 mx-1.5">/</span>
                        <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          {hop.operation}
                        </span>
                      </td>
                      <td className="py-2 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {hop.facility ?? '—'}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {hop.durationMs.toLocaleString()} ms
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {hop.expectedDestWaitMs.toLocaleString()} ms
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                        {hop.destWaitMs.toLocaleString()} ms
                      </td>
                      <td
                        className={`py-2 px-4 text-right font-mono tabular-nums font-medium ${
                          hopDelta > 0
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {hopDelta > 0 ? `+${hopDelta.toLocaleString()}` : hopDelta.toLocaleString()} ms
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Source Snippet Context */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-slate-100 font-mono">
            <Sparkles className="w-3.5 h-3.5 text-slate-400" />
            {task.targetFile}
          </div>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Compile: {task.compileCmd}
          </span>
        </div>
        <pre className="p-4 text-xs font-mono bg-slate-950 text-slate-200 overflow-x-auto leading-relaxed">
          {task.sourceSnippet.split('\n').map((line, i) => (
            <div key={i} className="flex">
              <span className="w-8 shrink-0 select-none text-slate-500 text-right pr-3">
                {i + 1}
              </span>
              <span>{line}</span>
            </div>
          ))}
        </pre>
      </div>
    </div>
  );
}
