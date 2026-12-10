import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, TerminalSquare } from 'lucide-react';
import type { CliConfig } from '../types.ts';
import {
  buildCombinedInstallerScript,
  generateCliArtifacts,
} from '../utils/cliBundleGenerator.ts';

interface CliSetupExportViewProps {
  config: CliConfig;
  onUpdateConfig: (next: CliConfig) => void;
}

export function CliSetupExportView({
  config,
  onUpdateConfig,
}: CliSetupExportViewProps) {
  const artifacts = useMemo(() => generateCliArtifacts(config), [config]);
  const [selectedId, setSelectedId] = useState<string>(artifacts[0]?.id ?? 'grok-park');
  const [copied, setCopied] = useState(false);

  const activeArtifact =
    artifacts.find((a) => a.id === selectedId) ?? artifacts[0];

  const handleCopy = async (content: string) => {
    await navigator.clipboard.writeText(content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadBundle = () => {
    const installer = buildCombinedInstallerScript(config);
    handleDownload('install-trace-handoff.sh', installer);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            CLI Setup & Export Bundle
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Generate repo-ready Git hooks, the Gemini swarm Node CLI worker, and Antigravity workflow prompts for your local environment.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadBundle}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download Installer Script
        </button>
      </div>

      {/* End-to-End CLI Loop Diagram */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3">
          CLI Handoff Loop
        </div>
        <pre className="text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto leading-relaxed">
{`[1] Grok Build fails SLA  ──► ./scripts/grok-park.sh   ──► ${config.parkedDir}/<TASK_ID>.json + trace
                                                                      │
[2] Gemini Swarm Worker   ──► node scripts/gemini-swarm-worker.mjs ◄──┘
      (Trace → Root-Cause → Diff)
            │
            ▼
[3] ${config.parkedDir}/<TASK_ID>.handoff.json + .patch ──► ./scripts/grok-resume.sh ──► git commit & compile`}
        </pre>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Configuration Panel */}
        <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Repository Settings
          </h2>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Parked Tasks Folder
            </label>
            <input
              type="text"
              value={config.parkedDir}
              onChange={(e) => onUpdateConfig({ ...config, parkedDir: e.target.value })}
              className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Park Branch Prefix
              </label>
              <input
                type="text"
                value={config.parkBranchPrefix}
                onChange={(e) =>
                  onUpdateConfig({ ...config, parkBranchPrefix: e.target.value })
                }
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Target Branch
              </label>
              <input
                type="text"
                value={config.targetBranch}
                onChange={(e) =>
                  onUpdateConfig({ ...config, targetBranch: e.target.value })
                }
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default Compile & Test Command
            </label>
            <input
              type="text"
              value={config.compileCommand}
              onChange={(e) =>
                onUpdateConfig({ ...config, compileCommand: e.target.value })
              }
              className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Gemini CLI Model
              </label>
              <select
                value={config.modelName}
                onChange={(e) =>
                  onUpdateConfig({ ...config, modelName: e.target.value })
                }
                className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
              >
                <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
                <option value="gemini-4-neon">gemini-4-neon</option>
                <option value="gemini-4-carbon">gemini-4-carbon</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Max Changed Lines
              </label>
              <input
                type="number"
                min={2}
                max={40}
                value={config.maxDiffLines}
                onChange={(e) =>
                  onUpdateConfig({
                    ...config,
                    maxDiffLines: Math.max(2, Number(e.target.value) || 10),
                  })
                }
                className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="pt-2 space-y-2.5 border-t border-slate-200 dark:border-slate-800">
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.includeAntigravityWorkflow}
                onChange={(e) =>
                  onUpdateConfig({
                    ...config,
                    includeAntigravityWorkflow: e.target.checked,
                  })
                }
                className="rounded border-slate-300 text-blue-600"
              />
              Include Antigravity `.agent/workflows/diagnose-parked.md`
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.autoCommitOnVerify}
                onChange={(e) =>
                  onUpdateConfig({
                    ...config,
                    autoCommitOnVerify: e.target.checked,
                  })
                }
                className="rounded border-slate-300 text-blue-600"
              />
              Auto-commit patch after Grok compile succeeds
            </label>
          </div>
        </div>

        {/* Script Inspector */}
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="flex items-center gap-1 overflow-x-auto px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
            {artifacts.map((art) => (
              <button
                key={art.id}
                type="button"
                onClick={() => setSelectedId(art.id)}
                className={`px-3 py-1.5 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeArtifact.id === art.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {art.filename}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                <TerminalSquare className="w-3.5 h-3.5 text-slate-500" />
                {activeArtifact.path}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {activeArtifact.purpose}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy(activeArtifact.content)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDownload(activeArtifact.filename, activeArtifact.content)
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>
          </div>

          <pre className="p-4 text-xs font-mono bg-slate-950 text-slate-200 overflow-x-auto max-h-[30rem] leading-relaxed">
            {activeArtifact.content}
          </pre>
        </div>
      </div>
    </div>
  );
}
