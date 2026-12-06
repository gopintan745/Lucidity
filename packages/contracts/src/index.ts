export * from './ids/index.js';
export * from './approval/index.js';
export * from './error/index.js';
export * from './event/index.js';
export * from './model/index.js';
export * from './run/index.js';
export * from './tasks/index.js';
export * from './tool/index.js';
export * from './worker/index.js';

export type Placement = 'local' | 'cloud' | 'hybrid';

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
