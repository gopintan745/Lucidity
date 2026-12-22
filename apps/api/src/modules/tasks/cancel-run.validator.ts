import { EVENT_JSON_LIMITS } from '@lucidity-runtime/contracts';

import type { ApiProblem } from './create-task.validator.js';

export interface CancelRunInput {
  readonly reason?: string;
}

export type CancelRunValidationResult =
  | { readonly ok: true; readonly value: CancelRunInput }
  | { readonly ok: false; readonly problem: ApiProblem };

function problem(code: string, title: string, detail: string, field?: string): ApiProblem {
  return {
    type: `https://lucidity.dev/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status: 400,
    code,
    detail,
    ...(field ? { field } : {}),
  };
}

export function validateCancelRunInput(value: unknown): CancelRunValidationResult {
  if (value === undefined) {
    return { ok: true, value: {} };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {
      ok: false,
      problem: problem(
        'VALIDATION_CANCEL_REQUEST_INVALID',
        'Invalid cancel request',
        'The request body must be an object.',
      ),
    };
  }

  const body = value as Record<string, unknown>;
  const unsupportedField = Object.keys(body).find((key) => key !== 'reason');
  if (unsupportedField) {
    return {
      ok: false,
      problem: problem(
        'VALIDATION_CANCEL_REQUEST_INVALID',
        'Invalid cancel request',
        `Unsupported property: ${unsupportedField}.`,
        unsupportedField,
      ),
    };
  }
  if (body.reason !== undefined && typeof body.reason !== 'string') {
    return {
      ok: false,
      problem: problem(
        'VALIDATION_CANCEL_REASON_INVALID',
        'Invalid cancel reason',
        'reason must be a string.',
        'reason',
      ),
    };
  }
  if (
    typeof body.reason === 'string' &&
    Buffer.byteLength(body.reason, 'utf8') > EVENT_JSON_LIMITS.maxStringBytes
  ) {
    return {
      ok: false,
      problem: problem(
        'VALIDATION_CANCEL_REASON_TOO_LARGE',
        'Cancel reason is too large',
        `reason must not exceed ${EVENT_JSON_LIMITS.maxStringBytes} UTF-8 bytes.`,
        'reason',
      ),
    };
  }

  return {
    ok: true,
    value: body.reason === undefined ? {} : { reason: body.reason },
  };
}
