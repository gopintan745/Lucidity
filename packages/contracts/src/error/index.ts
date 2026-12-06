import type { JsonValue } from '../run/index.js';

export type ErrorCategory =
  | 'validation'
  | 'authorization'
  | 'policy'
  | 'worker'
  | 'provider'
  | 'tool'
  | 'storage'
  | 'budget'
  | 'internal';

export type ErrorCode = `${
  | 'VALIDATION'
  | 'AUTH'
  | 'POLICY'
  | 'WORKER'
  | 'MODEL'
  | 'TOOL'
  | 'STORAGE'
  | 'BUDGET'
  | 'INTERNAL'}_${string}`;

export interface ErrorCorrelation {
  readonly correlationId: string;
  readonly requestId?: string;
  readonly traceId?: string;
}

export interface RuntimeError extends ErrorCorrelation {
  readonly code: ErrorCode;
  readonly category: ErrorCategory;
  readonly message: string;
  readonly retryable: boolean;
  readonly details?: JsonValue;
}

export interface RuntimeErrorInput extends ErrorCorrelation {
  readonly code: ErrorCode;
  readonly category: ErrorCategory;
  readonly message: string;
  readonly retryable: boolean;
  readonly details?: JsonValue;
}

export class RuntimeContractError extends Error implements RuntimeError {
  readonly code: ErrorCode;
  readonly category: ErrorCategory;
  readonly retryable: boolean;
  readonly correlationId: string;
  readonly requestId?: string;
  readonly traceId?: string;
  readonly details?: JsonValue;

  constructor(input: RuntimeErrorInput) {
    super(input.message);
    this.name = 'RuntimeContractError';
    this.code = input.code;
    this.category = input.category;
    this.retryable = input.retryable;
    this.correlationId = input.correlationId;
    this.requestId = input.requestId;
    this.traceId = input.traceId;
    this.details = input.details;
  }

  toRuntimeError(): RuntimeError {
    return {
      code: this.code,
      category: this.category,
      message: this.message,
      retryable: this.retryable,
      correlationId: this.correlationId,
      ...(this.requestId === undefined ? {} : { requestId: this.requestId }),
      ...(this.traceId === undefined ? {} : { traceId: this.traceId }),
      details: this.details,
    };
  }
}

export function isRuntimeError(value: unknown): value is RuntimeError {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const error = value as Record<string, unknown>;

  return (
    typeof error.code === 'string' &&
    error.code.length > 0 &&
    typeof error.category === 'string' &&
    error.category.length > 0 &&
    typeof error.message === 'string' &&
    error.message.length > 0 &&
    typeof error.retryable === 'boolean' &&
    typeof error.correlationId === 'string' &&
    error.correlationId.length > 0
  );
}

export function isRetryable(error: Pick<RuntimeError, 'retryable'>): boolean {
  return error.retryable;
}
