import type { PolicySnapshot, RunInput } from './run/index.js';

export * from './ids/index.js';
export * from './event/index.js';
export * from './model/index.js';
export * from './run/index.js';
export * from './tasks/index.js';
export * from './tool/index.js';

export type Placement = 'local' | 'cloud' | 'hybrid';

export interface JobEnvelope extends RunInput {
  attempt: number;
  policySnapshot: PolicySnapshot;
  capabilityScope: string[];
  artifactRefs: string[];
  deadline: string;
  eventCursor?: string;
  protocolVersion: 1;
}

export interface RuntimeEvent {
  id: string;
  workspaceId: string;
  taskId: string;
  runId: string;
  sequence: number;
  type: string;
  schemaVersion: 1;
  timestamp: string;
  data: Record<string, unknown>;
}
