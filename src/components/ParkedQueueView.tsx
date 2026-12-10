import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileCode2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ParkedTask, TaskStatus } from '../types.ts';
import { parseTraceToHops, summarizeDestWait } from '../utils/traceParser.ts';

interface ParkedQueueViewProps {
  tasks: ParkedTask[];
  selectedTaskId: string;
  onSelectTask: (taskId: string) => void;
  onOpenPipeline: (taskId: string) => void;
  onAddTask: (task: ParkedTask) => void;
  onDeleteTask: (taskId: string) => void;
  onResetDefaults: () => void;
}

type StatusFilter = 'all' | TaskStatus;

export const STATUS_META: Record<
  TaskStatus,
  { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  parked: {
    label: 'Parked',
    colorClass: 'text-amber-700 dark:text-amber-400',
    Icon: Clock,
  },
  diagnosing: {
    label: 'Diagnosing',
    colorClass: 'text-blue-700 dark:text-blue-400',
    Icon: Clock,
  },
  ready_for_grok: {
    label: 'Ready for Grok',
    colorClass: 'text-blue-700 dark:text-blue-400',
    Icon: ArrowRight,
  },
  compiled: {
    label: 'Compiled',
    colorClass: 'text-emerald-700 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
};

export function ParkedQueueView({
  tasks,
  selectedTaskId,
  onSelectTask,
  onOpenPipeline,
  onAddTask,
  onDeleteTask,
  onResetDefaults,
}: ParkedQueueViewProps) {
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);

  // Park New Task modal form state
  const [newTitle, setNewTitle] = useState('');
  const [newRoute, setNewRoute] = useState('SFO-HUB-01 -> DEN-DIST-04');
  const [newTargetFile, setNewTargetFile] = useState('src/dispatch/routePlanner.ts');
  const [newCompileCmd, setNewCompileCmd] = useState('npm run build && npm test -- routePlanner');
  const [newReason, setNewReason] = useState(
    'Grok Build SLA assertion failed: destination wait exceeded expected threshold.'
  );
  const [newSourceSnippet, setNewSourceSnippet] = useState(
    `export function computeDockBufferMs(queueDepth: number, expedited: boolean): number {\n  const base = queueDepth * 420;\n  return expedited ? base * 2 : base;\n}`
  );
  const [newRawTrace, setNewRawTrace] = useState(
    `{"ts":"2026-12-10T14:00:00Z","event_id":"evt-101","service":"dispatch-planner","stage":"computeDockBufferMs","facility":"DEN-DIST-04","duration_ms":3360,"dest_wait_ms":3360,"expected_dest_wait_ms":600,"level":"error"}`
  );
  const [formError, setFormError] = useState<string | null>(null);

  const filteredTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((t) => {
      if (filter !== 'all' && t.status !== filter) return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.facilityRoute.toLowerCase().includes(q) ||
        t.targetFile.toLowerCase().includes(q)
      );
    });
  }, [tasks, filter, query]);

  const counts = useMemo(() => {
    return {
      all: tasks.length,
      parked: tasks.filter((t) => t.status === 'parked').length,
      ready_for_grok: tasks.filter((t) => t.status === 'ready_for_grok').length,
      compiled: tasks.filter((t) => t.status === 'compiled').length,
    };
  }, [tasks]);

  const detectedPreview = useMemo(() => {
    const parsed = parseTraceToHops(newRawTrace, 500);
    const summary = summarizeDestWait(parsed.hops);
    return { ...parsed, summary };
  }, [newRawTrace]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setNewRawTrace(reader.result);
        setFormError(null);
      }
    };
    reader.readAsText(file);
  };

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) {
      setFormError('Enter a short regression title.');
      return;
    }
    if (detectedPreview.parseError || detectedPreview.hops.length === 0) {
      setFormError(detectedPreview.parseError ?? 'Provide a valid JSONL or OpenTelemetry trace.');
      return;
    }

    const nextNum = 420 + tasks.length;
    const id = `TASK-SC-${nextNum}`;
    const created: ParkedTask = {
      id,
      title: newTitle.trim(),
      facilityRoute: newRoute.trim() || 'HUB-01 -> DEST-02',
      repoBranch: `parked/${id.toLowerCase()}`,
      targetFile: newTargetFile.trim() || 'src/dispatch/handler.ts',
      compileCmd: newCompileCmd.trim() || 'npm run build',
      status: 'parked',
      traceFormat: detectedPreview.format,
      expectedDestWaitMs: detectedPreview.summary.expectedMs || 500,
      actualDestWaitMs: detectedPreview.summary.actualMs || 1500,
      parkedReason: newReason.trim(),
      sourceSnippet: newSourceSnippet,
      rawTrace: newRawTrace,
      createdAt: new Date().toISOString(),
    };

    onAddTask(created);
    setIsModalOpen(false);
    setNewTitle('');
    setFormError(null);
  };

  return (
    <div className="space-y-6">
      {/* Header & Metrics Summary Strip */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Parked Task Queue
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Tasks parked by Grok Build in <span className="font-mono text-xs">.parked-tasks/</span> awaiting Gemini swarm diagnosis and minimal patch return.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onResetDefaults}
            className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Reset Samples
          </button>
          <button
            type="button"
            onClick={() => setIsModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Park New Task
          </button>
        </div>
      </div>

      {/* Flat 4-column summary strip (single elevation, hairline dividers) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Tasks</div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {counts.all}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Awaiting Swarm</div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {counts.parked}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ready for Grok</div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-blue-700 dark:text-blue-400">
            {counts.ready_for_grok}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Compiled</div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {counts.compiled}
          </div>
        </div>
      </div>

      {/* Toolbar: Segmented Filter + Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg self-start">
          {(
            [
              { id: 'all', label: `All (${counts.all})` },
              { id: 'parked', label: `Parked (${counts.parked})` },
              { id: 'ready_for_grok', label: `Ready (${counts.ready_for_grok})` },
              { id: 'compiled', label: `Compiled (${counts.compiled})` },
            ] as Array<{ id: StatusFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by task ID, route, or file..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
          />
        </div>
      </div>

      {/* High-density Task Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {filteredTasks.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FileCode2 className="w-8 h-8 text-slate-400 mx-auto" />
            <h3 className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
              No parked tasks match this view
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Clear your search filter or park a new supply-chain trace task to diagnose.
            </p>
            <button
              type="button"
              onClick={() => {
                setFilter('all');
                setQuery('');
              }}
              className="mt-4 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Show All Tasks
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 px-4">Task & Route</th>
                  <th className="py-2.5 px-4">Target File</th>
                  <th className="py-2.5 px-4">Format</th>
                  <th className="py-2.5 px-4 text-right">Expected</th>
                  <th className="py-2.5 px-4 text-right">Actual</th>
                  <th className="py-2.5 px-4 text-right">Dest Wait Delta</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {filteredTasks.map((task) => {
                  const isSelected = task.id === selectedTaskId;
                  const delta = task.actualDestWaitMs - task.expectedDestWaitMs;
                  const meta = STATUS_META[task.status];
                  const StatusIcon = meta.Icon;

                  return (
                    <tr
                      key={task.id}
                      onClick={() => onSelectTask(task.id)}
                      className={`h-11 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-blue-50/60 dark:bg-blue-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {task.title}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 font-mono">
                          <span>{task.id}</span>
                          <span aria-hidden="true">·</span>
                          <span>{task.facilityRoute}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        {task.targetFile}
                      </td>
                      <td className="py-2.5 px-4 text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                        {task.traceFormat === 'otel' ? 'OTel' : 'JSONL'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {task.expectedDestWaitMs.toLocaleString()} ms
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {task.actualDestWaitMs.toLocaleString()} ms
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-red-700 dark:text-red-400">
                        +{delta.toLocaleString()} ms
                      </td>
                      <td className="py-2.5 px-4">
                        <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${meta.colorClass}`}>
                          <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                          {meta.label}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div
                          className="inline-flex items-center gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => onOpenPipeline(task.id)}
                            className="px-2.5 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900 rounded hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            {task.diagnosis ? 'Inspect' : 'Diagnose'}
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove ${task.id}`}
                            onClick={() => onDeleteTask(task.id)}
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Park New Task Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Park Supply-Chain Task & Trace
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Import a JSONL or OpenTelemetry trace file from a failing Grok Build run.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="p-6 space-y-4">
              {formError && (
                <div className="flex items-center gap-2 px-3 py-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Task Summary
                  </label>
                  <input
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g., Dock buffer doubles expedited wait"
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Facility Route
                  </label>
                  <input
                    type="text"
                    value={newRoute}
                    onChange={(e) => setNewRoute(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Target File Path
                  </label>
                  <input
                    type="text"
                    value={newTargetFile}
                    onChange={(e) => setNewTargetFile(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Grok Compile Command
                  </label>
                  <input
                    type="text"
                    value={newCompileCmd}
                    onChange={(e) => setNewCompileCmd(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Parked Reason
                </label>
                <input
                  type="text"
                  value={newReason}
                  onChange={(e) => setNewReason(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Source File Snippet
                </label>
                <textarea
                  rows={4}
                  value={newSourceSnippet}
                  onChange={(e) => setNewSourceSnippet(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Trace Payload (JSONL or OpenTelemetry JSON)
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Upload trace file
                    <input
                      type="file"
                      accept=".json,.jsonl,.log,.txt"
                      onChange={handleFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>
                <textarea
                  rows={5}
                  value={newRawTrace}
                  onChange={(e) => setNewRawTrace(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  <span>
                    Detected: {detectedPreview.format === 'otel' ? 'OpenTelemetry' : 'JSONL'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Hops: {detectedPreview.hops.length}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Peak Delta: +{detectedPreview.summary.deltaMs.toLocaleString()} ms
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
                >
                  Add to Parked Queue
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
