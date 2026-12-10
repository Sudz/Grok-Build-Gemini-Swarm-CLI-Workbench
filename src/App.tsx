import React, { useEffect, useMemo, useState } from 'react';
import {
  GitPullRequestArrow,
  Layers,
  Menu,
  Moon,
  Sun,
  Terminal,
  Workflow,
  X,
} from 'lucide-react';
import { CliSetupExportView } from './components/CliSetupExportView.tsx';
import { HandoffResumeView } from './components/HandoffResumeView.tsx';
import { ParkedQueueView, STATUS_META } from './components/ParkedQueueView.tsx';
import { SwarmPipelineView } from './components/SwarmPipelineView.tsx';
import { DEFAULT_CLI_CONFIG, INITIAL_PARKED_TASKS } from './data/sampleTasks.ts';
import type {
  ActiveView,
  CliConfig,
  CompileVerificationResult,
  ParkedTask,
  SwarmDiagnosis,
} from './types.ts';

const STORAGE_TASKS_KEY = 'tracehandoff.tasks.v1';
const STORAGE_CONFIG_KEY = 'tracehandoff.cliconfig.v1';
const STORAGE_THEME_KEY = 'tracehandoff.theme.v1';

const NAV_ITEMS: Array<{
  id: ActiveView;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'queue', label: 'Parked Queue', Icon: Layers },
  { id: 'pipeline', label: 'Swarm Pipeline', Icon: Workflow },
  { id: 'handoff', label: 'Handoff & Resume', Icon: GitPullRequestArrow },
  { id: 'cli', label: 'CLI Setup & Export', Icon: Terminal },
];

export default function App() {
  const [tasks, setTasks] = useState<ParkedTask[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_TASKS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as ParkedTask[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to defaults
    }
    return INITIAL_PARKED_TASKS;
  });

  const [cliConfig, setCliConfig] = useState<CliConfig>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_CONFIG_KEY);
      if (saved) return { ...DEFAULT_CLI_CONFIG, ...JSON.parse(saved) };
    } catch {
      // Fallback to defaults
    }
    return DEFAULT_CLI_CONFIG;
  });

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [activeView, setActiveView] = useState<ActiveView>('queue');
  const [selectedTaskId, setSelectedTaskId] = useState<string>(
    () => tasks[0]?.id ?? INITIAL_PARKED_TASKS[0].id
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem(STORAGE_THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage quota errors
    }
  }, [isDark]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(tasks));
    } catch {
      // Ignore storage quota errors
    }
  }, [tasks]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(cliConfig));
    } catch {
      // Ignore storage quota errors
    }
  }, [cliConfig]);

  const selectedTask = useMemo(() => {
    return tasks.find((t) => t.id === selectedTaskId) ?? tasks[0];
  }, [tasks, selectedTaskId]);

  const handleAddTask = (task: ParkedTask) => {
    setTasks((prev) => [task, ...prev]);
    setSelectedTaskId(task.id);
  };

  const handleDeleteTask = (taskId: string) => {
    setTasks((prev) => {
      const next = prev.filter((t) => t.id !== taskId);
      if (selectedTaskId === taskId && next.length > 0) {
        setSelectedTaskId(next[0].id);
      }
      return next;
    });
  };

  const handleResetDefaults = () => {
    setTasks(INITIAL_PARKED_TASKS);
    setSelectedTaskId(INITIAL_PARKED_TASKS[0].id);
  };

  const handleDiagnosisStart = (taskId: string) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status: 'diagnosing' } : t))
    );
  };

  const handleDiagnosisComplete = (taskId: string, diagnosis: SwarmDiagnosis) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: 'ready_for_grok',
              expectedDestWaitMs: diagnosis.traceReport.expectedDestWaitMs,
              actualDestWaitMs: diagnosis.traceReport.actualDestWaitMs,
              diagnosis,
              verification: undefined,
            }
          : t
      )
    );
  };

  const handleDiagnosisError = (taskId: string) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? { ...t, status: t.diagnosis ? 'ready_for_grok' : 'parked' }
          : t
      )
    );
  };

  const handleVerifyCompile = (
    taskId: string,
    verification: CompileVerificationResult
  ) => {
    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: verification.appliedCleanly ? 'compiled' : t.status,
              verification,
            }
          : t
      )
    );
  };

  const activeNavLabel =
    NAV_ITEMS.find((item) => item.id === activeView)?.label ?? 'Parked Queue';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
          TraceHandoff
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav className="p-3 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.Icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveView(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Task Switcher */}
      <div className="px-4 pt-4 pb-2 border-t border-slate-200 dark:border-slate-800">
        <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
          Active Parked Tasks
        </div>
      </div>
      <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1">
        {tasks.map((t) => {
          const isSelected = selectedTask?.id === t.id;
          const meta = STATUS_META[t.status];
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setSelectedTaskId(t.id);
                if (activeView === 'cli') setActiveView('pipeline');
                setMobileMenuOpen(false);
              }}
              className={`w-full text-left px-3 py-2 rounded-md transition-colors cursor-pointer ${
                isSelected
                  ? 'bg-blue-50/70 dark:bg-blue-950/30 text-slate-900 dark:text-slate-100'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="font-semibold">{t.id}</span>
                <span className={meta.colorClass}>{meta.label}</span>
              </div>
              <div className="mt-0.5 text-xs truncate text-slate-600 dark:text-slate-400">
                {t.title}
              </div>
            </button>
          );
        })}
      </div>

      {/* Footer Theme Switch */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setIsDark((d) => !d)}
          className="w-full flex items-center justify-between px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {isDark ? 'Light Appearance' : 'Dark Appearance'}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-950/40"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary CTA on right */}
        <header className="h-14 px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-6 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Grok Build
              </span>
              <span aria-hidden="true">/</span>
              <span className="whitespace-nowrap">{activeNavLabel}</span>
              {selectedTask && activeView !== 'cli' && (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="font-mono text-slate-900 dark:text-slate-100 truncate">
                    {selectedTask.id}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="shrink-0">
            {activeView === 'cli' ? (
              <button
                type="button"
                onClick={() => setActiveView('pipeline')}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Swarm Workbench
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveView('cli')}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Export CLI Scripts
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto p-6 lg:p-8">
          {activeView === 'queue' && (
            <ParkedQueueView
              tasks={tasks}
              selectedTaskId={selectedTask?.id ?? ''}
              onSelectTask={(id) => setSelectedTaskId(id)}
              onOpenPipeline={(id) => {
                setSelectedTaskId(id);
                setActiveView('pipeline');
              }}
              onAddTask={handleAddTask}
              onDeleteTask={handleDeleteTask}
              onResetDefaults={handleResetDefaults}
            />
          )}

          {activeView === 'pipeline' && selectedTask && (
            <SwarmPipelineView
              task={selectedTask}
              maxDiffLines={cliConfig.maxDiffLines}
              onDiagnosisStart={handleDiagnosisStart}
              onDiagnosisComplete={handleDiagnosisComplete}
              onDiagnosisError={handleDiagnosisError}
              onGoToHandoff={() => setActiveView('handoff')}
            />
          )}

          {activeView === 'handoff' && selectedTask && (
            <HandoffResumeView
              task={selectedTask}
              onBackToPipeline={() => setActiveView('pipeline')}
              onVerifyCompile={handleVerifyCompile}
            />
          )}

          {activeView === 'cli' && (
            <CliSetupExportView
              config={cliConfig}
              onUpdateConfig={setCliConfig}
            />
          )}
        </main>
      </div>
    </div>
  );
}
