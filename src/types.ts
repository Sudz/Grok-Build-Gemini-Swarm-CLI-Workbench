export type TraceFormat = 'jsonl' | 'otel';

export type TaskStatus = 'parked' | 'diagnosing' | 'ready_for_grok' | 'compiled';

export interface NormalizedTraceHop {
  id: string;
  parentId?: string;
  service: string;
  operation: string;
  facility?: string;
  startOffsetMs: number;
  durationMs: number;
  destWaitMs: number;
  expectedDestWaitMs: number;
  destWeightKg?: number;
  expectedDestWeightKg?: number;
  destWeightDeltaKg?: number;
  status: 'ok' | 'warn' | 'error';
  attributes: Record<string, string | number | boolean>;
}

export interface TraceReport {
  formatDetected: TraceFormat;
  expectedDestWaitMs: number;
  actualDestWaitMs: number;
  destWaitDeltaMs: number;
  destWeightDeltaKg?: number;
  bottleneckStage: string;
  anomalousHopIds: string[];
  traceSummary: string;
  agentDurationMs: number;
}

export interface RootCauseReport {
  implicatedFile: string;
  implicatedSymbol: string;
  implicatedLines: string;
  mechanism: string;
  minimalChangeGuardrail: string;
  rootCauseSummary: string;
  agentDurationMs: number;
}

export interface DiffReport {
  targetFile: string;
  unifiedDiff: string;
  linesChanged: number;
  patchedSnippet: string;
  commitMessage: string;
  verificationNotes: string;
  handoffJson: string;
  agentDurationMs: number;
}

export interface SwarmDiagnosis {
  diagnosedAt: string;
  model: string;
  traceReport: TraceReport;
  rootCauseReport: RootCauseReport;
  diffReport: DiffReport;
}

export interface CompileVerificationResult {
  appliedCleanly: boolean;
  commitHash: string;
  compileCommand: string;
  compileOutput: string[];
  verifiedAt: string;
}

export interface ParkedTask {
  id: string;
  title: string;
  facilityRoute: string;
  repoBranch: string;
  targetFile: string;
  compileCmd: string;
  status: TaskStatus;
  traceFormat: TraceFormat;
  expectedDestWaitMs: number;
  actualDestWaitMs: number;
  parkedReason: string;
  sourceSnippet: string;
  rawTrace: string;
  createdAt: string;
  diagnosis?: SwarmDiagnosis;
  verification?: CompileVerificationResult;
}

export interface CliConfig {
  parkedDir: string;
  parkBranchPrefix: string;
  targetBranch: string;
  compileCommand: string;
  modelName: string;
  maxDiffLines: number;
  includeAntigravityWorkflow: boolean;
  autoCommitOnVerify: boolean;
}

export type ActiveView = 'queue' | 'pipeline' | 'handoff' | 'cli';

export type SwarmStageKey = 'trace' | 'root_cause' | 'diff';
