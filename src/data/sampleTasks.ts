import type { CliConfig, ParkedTask } from '../types.ts';

export const DEFAULT_CLI_CONFIG: CliConfig = {
  parkedDir: '.parked-tasks',
  parkBranchPrefix: 'parked/',
  targetBranch: 'main',
  compileCommand: 'npm run build && npm test -- --runInBand',
  modelName: 'gemini-4-hydrogen',
  maxDiffLines: 10,
  includeAntigravityWorkflow: true,
  autoCommitOnVerify: true,
};

export const INITIAL_PARKED_TASKS: ParkedTask[] = [
  {
    id: 'TASK-SC-401',
    title: 'Cross-dock gate slot scan causes dest_wait spike',
    facilityRoute: 'RTM-HUB-04 -> DFW-EAST-12',
    repoBranch: 'parked/task-sc-401-dock-wait',
    targetFile: 'src/dispatch/dockAllocator.ts',
    compileCmd: 'npm run build && npm test -- dockAllocator',
    status: 'parked',
    traceFormat: 'otel',
    expectedDestWaitMs: 650,
    actualDestWaitMs: 4820,
    parkedReason:
      'Grok Build SLA assertion failed: destination dock wait exceeded 1200ms threshold (observed 4820ms) during peak manifest wave.',
    createdAt: '2026-12-10T11:42:00Z',
    sourceSnippet: `export interface DockSlot {
  bayId: string;
  facilityCode: string;
  availableAtMs: number;
  occupied: boolean;
}

export async function assignDestinationDock(
  slots: DockSlot[],
  facilityCode: string,
  nowMs: number
): Promise<DockSlot | null> {
  let chosen: DockSlot | null = null;
  for (const slot of slots) {
    // Wait for remote bay sensor refresh on every slot sequentially
    await new Promise((resolve) => setTimeout(resolve, 180));
    if (slot.facilityCode === facilityCode && !slot.occupied && slot.availableAtMs <= nowMs) {
      chosen = slot;
      break;
    }
  }
  return chosen;
}`,
    rawTrace: JSON.stringify(
      {
        resourceSpans: [
          {
            scopeSpans: [
              {
                spans: [
                  {
                    spanId: 'sp-1001',
                    serviceName: 'manifest-ingress',
                    name: 'validateManifestHeader',
                    startTimeMs: 1733830000000,
                    durationMs: 42,
                    status: { code: 'OK' },
                    attributes: {
                      'supplychain.facility': 'RTM-HUB-04',
                      'supplychain.dest_wait_ms': 38,
                      'supplychain.expected_dest_wait_ms': 50,
                    },
                  },
                  {
                    spanId: 'sp-1002',
                    parentSpanId: 'sp-1001',
                    serviceName: 'carrier-router',
                    name: 'resolveDestinationFacility',
                    startTimeMs: 1733830000045,
                    durationMs: 115,
                    status: { code: 'OK' },
                    attributes: {
                      'supplychain.facility': 'DFW-EAST-12',
                      'supplychain.dest_wait_ms': 110,
                      'supplychain.expected_dest_wait_ms': 150,
                    },
                  },
                  {
                    spanId: 'sp-1003',
                    parentSpanId: 'sp-1002',
                    serviceName: 'dock-allocator',
                    name: 'assignDestinationDock',
                    startTimeMs: 1733830000165,
                    durationMs: 4840,
                    status: { code: 'ERROR' },
                    attributes: {
                      'supplychain.facility': 'DFW-EAST-12',
                      'supplychain.dest_wait_ms': 4820,
                      'supplychain.expected_dest_wait_ms': 650,
                      'dock.slots_scanned': 26,
                      'dock.serial_sensor_polls': 26,
                    },
                  },
                  {
                    spanId: 'sp-1004',
                    parentSpanId: 'sp-1003',
                    serviceName: 'dispatch-emitter',
                    name: 'publishGateTicket',
                    startTimeMs: 1733830005010,
                    durationMs: 28,
                    status: { code: 'OK' },
                    attributes: {
                      'supplychain.facility': 'DFW-EAST-12',
                      'supplychain.dest_wait_ms': 25,
                      'supplychain.expected_dest_wait_ms': 40,
                    },
                  },
                ],
              },
            ],
          },
        ],
      },
      null,
      2
    ),
  },
  {
    id: 'TASK-SC-408',
    title: 'Cold-chain customs hold backoff clamped too high',
    facilityRoute: 'SHA-PORT-02 -> LAX-COLD-07',
    repoBranch: 'parked/task-sc-408-customs-backoff',
    targetFile: 'src/routing/customsRetryPolicy.ts',
    compileCmd: 'npm run build && npm test -- customsRetryPolicy',
    status: 'parked',
    traceFormat: 'jsonl',
    expectedDestWaitMs: 3200,
    actualDestWaitMs: 30450,
    parkedReason:
      'Grok Build parked task: reefer container clearance poll waited 30.45s on transient 503 instead of 3.2s SLA.',
    createdAt: '2026-12-10T12:15:00Z',
    sourceSnippet: `export interface RetryConfig {
  baseDelayMs: number;
  maxDelayMs: number;
  attempt: number;
}

export function computeCustomsPollDelayMs(cfg: RetryConfig): number {
  const exponential = cfg.baseDelayMs * Math.pow(2, cfg.attempt);
  // Regression: min/max clamp inverted, forcing floor of maxDelayMs (30000ms)
  return Math.max(exponential, cfg.maxDelayMs);
}`,
    rawTrace: [
      JSON.stringify({
        ts: '2026-12-10T12:14:01.000Z',
        event_id: 'evt-901',
        service: 'coldchain-ingest',
        stage: 'containerTemperatureCheck',
        facility: 'SHA-PORT-02',
        duration_ms: 84,
        dest_wait_ms: 80,
        expected_dest_wait_ms: 120,
        level: 'ok',
      }),
      JSON.stringify({
        ts: '2026-12-10T12:14:01.100Z',
        event_id: 'evt-902',
        service: 'customs-broker-client',
        stage: 'computeCustomsPollDelayMs',
        facility: 'LAX-COLD-07',
        duration_ms: 30450,
        dest_wait_ms: 30450,
        expected_dest_wait_ms: 3200,
        attempt: 1,
        base_delay_ms: 1500,
        max_delay_ms: 30000,
        level: 'error',
      }),
      JSON.stringify({
        ts: '2026-12-10T12:14:31.560Z',
        event_id: 'evt-903',
        service: 'reefer-gate-release',
        stage: 'releaseCustomsHold',
        facility: 'LAX-COLD-07',
        duration_ms: 140,
        dest_wait_ms: 135,
        expected_dest_wait_ms: 200,
        level: 'ok',
      }),
    ].join('\n'),
  },
  {
    id: 'TASK-SC-412',
    title: 'Expedited pallet batch waits for full-truck fill',
    facilityRoute: 'ORD-CROSS-09 -> ATL-DIST-03',
    repoBranch: 'parked/task-sc-412-pallet-flush',
    targetFile: 'src/manifest/consolidationQueue.ts',
    compileCmd: 'npm run build && npm test -- consolidationQueue',
    status: 'parked',
    traceFormat: 'otel',
    expectedDestWaitMs: 450,
    actualDestWaitMs: 6180,
    parkedReason:
      'Grok Build simulation regression: expedited SKU manifests stall in destination staging queue until palletCount === 24.',
    createdAt: '2026-12-10T13:05:00Z',
    sourceSnippet: `export interface PalletBatch {
  batchId: string;
  priorityTier: 'standard' | 'expedited';
  palletCount: number;
  capacityLimit: number;
}

export function shouldFlushDestinationBatch(batch: PalletBatch): boolean {
  if (batch.palletCount === 0) return false;
  // Bug: expedited batches still blocked until full truckload
  return batch.palletCount >= batch.capacityLimit;
}`,
    rawTrace: JSON.stringify(
      {
        spans: [
          {
            spanId: 'sp-3101',
            serviceName: 'pallet-scanner',
            name: 'ingestManifestScan',
            startTimeMs: 1733835900000,
            durationMs: 65,
            status: { code: 'OK' },
            attributes: {
              'supplychain.facility': 'ORD-CROSS-09',
              'supplychain.dest_wait_ms': 60,
              'supplychain.expected_dest_wait_ms': 100,
            },
          },
          {
            spanId: 'sp-3102',
            parentSpanId: 'sp-3101',
            serviceName: 'consolidation-queue',
            name: 'shouldFlushDestinationBatch',
            startTimeMs: 1733835900070,
            durationMs: 6210,
            status: { code: 'ERROR' },
            attributes: {
              'supplychain.facility': 'ATL-DIST-03',
              'supplychain.dest_wait_ms': 6180,
              'supplychain.expected_dest_wait_ms': 450,
              'pallet.priority_tier': 'expedited',
              'pallet.count': 9,
              'pallet.capacity_limit': 24,
            },
          },
        ],
      },
      null,
      2
    ),
  },
];
