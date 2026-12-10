import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Play,
  Terminal,
} from 'lucide-react';
import type { CompileVerificationResult, ParkedTask } from '../types.ts';
import { validatePatchAndSimulateCompile } from '../utils/traceParser.ts';

interface HandoffResumeViewProps {
  task: ParkedTask;
  onBackToPipeline: () => void;
  onVerifyCompile: (taskId: string, result: CompileVerificationResult) => void;
}

export function HandoffResumeView({
  task,
  onBackToPipeline,
  onVerifyCompile,
}: HandoffResumeViewProps) {
  const [copiedKey, setCopiedKey] = useState<'json' | 'patch' | null>(null);

  const diagnosis = task.diagnosis;

  const copyText = async (text: string, key: 'json' | 'patch') => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const downloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSimulateGrokResume = () => {
    if (!diagnosis) return;
    const sim = validatePatchAndSimulateCompile(
      diagnosis.diffReport.unifiedDiff,
      diagnosis.diffReport.patchedSnippet,
      task.compileCmd,
      diagnosis.diffReport.targetFile
    );
    onVerifyCompile(task.id, {
      ...sim,
      compileCommand: task.compileCmd,
      verifiedAt: new Date().toISOString(),
    });
  };

  if (!diagnosis) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          No Handoff Generated Yet for {task.id}
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          Run the 3-agent Gemini swarm pipeline first to produce the minimal unified patch and <span className="font-mono text-xs">.handoff.json</span> payload for Grok Build.
        </p>
        <button
          type="button"
          onClick={onBackToPipeline}
          className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Go to Swarm Pipeline
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
            .parked-tasks/{task.id}.handoff.json · {diagnosis.diffReport.linesChanged} lines changed
          </div>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Handoff & Grok Build Resume
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Inspect the structured handoff artifact returned to Grok Build and verify patch application, commit, and compilation.
          </p>
        </div>

        <button
          type="button"
          onClick={handleSimulateGrokResume}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          {task.verification ? 'Re-Verify Apply & Compile' : 'Simulate Grok Apply & Compile'}
        </button>
      </div>

      {/* Side-by-side Handoff JSON & Minimal Patch */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Handoff JSON */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <span className="text-xs font-semibold font-mono text-slate-900 dark:text-slate-100">
              {task.id}.handoff.json
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyText(diagnosis.diffReport.handoffJson, 'json')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {copiedKey === 'json' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedKey === 'json' ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadFile(`${task.id}.handoff.json`, diagnosis.diffReport.handoffJson)
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Download
              </button>
            </div>
          </div>
          <pre className="p-4 text-xs font-mono bg-slate-950 text-slate-200 overflow-x-auto max-h-96 leading-relaxed flex-1">
            {diagnosis.diffReport.handoffJson}
          </pre>
        </div>

        {/* Minimal Unified Patch */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <span className="text-xs font-semibold font-mono text-slate-900 dark:text-slate-100">
              {task.id}.patch
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyText(diagnosis.diffReport.unifiedDiff, 'patch')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                {copiedKey === 'patch' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedKey === 'patch' ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => downloadFile(`${task.id}.patch`, diagnosis.diffReport.unifiedDiff)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Download
              </button>
            </div>
          </div>
          <pre className="p-4 text-xs font-mono bg-slate-950 text-slate-200 overflow-x-auto max-h-96 leading-relaxed flex-1">
            {diagnosis.diffReport.unifiedDiff}
          </pre>
        </div>
      </div>

      {/* Patched Result & Grok Build Compile Verification */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold font-mono text-slate-900 dark:text-slate-100">
            Patched Output ({diagnosis.diffReport.targetFile})
          </div>
          <pre className="p-4 text-xs font-mono bg-slate-950 text-slate-200 overflow-x-auto max-h-72 leading-relaxed">
            {diagnosis.diffReport.patchedSnippet}
          </pre>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Terminal className="w-3.5 h-3.5 text-slate-500" />
              Grok Build Resume & Compile Check
            </div>
            {task.verification && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-medium ${
                  task.verification.appliedCleanly
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {task.verification.appliedCleanly ? 'Compiled Cleanly' : 'Patch Check Failed'}
              </span>
            )}
          </div>
          {task.verification ? (
            <pre className="p-4 text-xs font-mono bg-slate-950 text-emerald-300 overflow-x-auto flex-1 leading-relaxed">
              {task.verification.compileOutput.join('\n')}
            </pre>
          ) : (
            <div className="p-6 text-xs text-slate-500 dark:text-slate-400 flex-1 flex items-center justify-center text-center">
              Click <strong className="mx-1 text-slate-700 dark:text-slate-200">Simulate Grok Apply & Compile</strong> above to validate the unified diff hunks and run <span className="ml-1 font-mono">{task.compileCmd}</span>.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
