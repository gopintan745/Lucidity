export * from './ids/index.js';

export type Placement = 'local' | 'cloud' | 'hybrid';
export type RunStatus =
  | 'queued'
  | 'leased'
  | 'running'
  | 'awaiting_approval'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface RunInput {
  taskId: string;
  runId: string;
  workspaceId: string;
  agentVersion: string;
  userMessage: string;
  placement: Placement;
  limits: {
    maxSteps: number;
    maxWallTimeSeconds: number;
    maxToolCalls: number;
    maxTokens?: number;
  };
}

export interface JobEnvelope extends RunInput {
  attempt: number;
  policySnapshot: Record<string, unknown>;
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
