import type { RunInput } from '@lucidity-runtime/contracts';

export interface AgentRuntime {
  start(input: RunInput, deps: RuntimeDependencies): Promise<RunResult>;
  resume(checkpoint: RunCheckpoint, input: RunInput, deps: RuntimeDependencies): Promise<RunResult>;
  cancel(runId: string, reason?: string): Promise<void>;
}

export interface RuntimeDependencies {
  models: ModelGateway;
  tools: ToolExecutor;
  context: ContextProvider;
  policy: PolicyEngine;
  events: EventPublisher;
  artifacts: ArtifactStore;
}

export interface ModelGateway {
  complete(request: unknown): Promise<unknown>;
}
export interface ToolExecutor {
  invoke(toolId: string, input: unknown): Promise<unknown>;
}
export interface ContextProvider {
  assemble(input: RunInput): Promise<unknown>;
}
export interface PolicyEngine {
  authorize(action: unknown): Promise<'allow' | 'deny' | 'approval_required'>;
}
export interface EventPublisher {
  publish(event: unknown): Promise<void>;
}
export interface ArtifactStore {
  put(data: unknown): Promise<string>;
}
export interface RunCheckpoint {
  runId: string;
  step: number;
  state: Record<string, unknown>;
}
export interface RunResult {
  status: 'succeeded' | 'failed' | 'cancelled';
  output?: unknown;
}
