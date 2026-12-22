import type { ApiActorContextResolution } from './api-actor-context.js';

export interface ApiResponse {
  status(code: number): this;
  type(contentType: string): this;
}

export interface HttpProblem {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly detail: string;
}

export function scopeForbiddenProblem(): HttpProblem {
  return {
    type: 'https://lucidity.dev/problems/scope-forbidden',
    title: 'Access denied',
    status: 403,
    code: 'SCOPE_FORBIDDEN',
    detail: 'The requested workspace is not available to this actor.',
  };
}

export function authorizationProblem(
  resolution: ApiActorContextResolution,
): HttpProblem | undefined {
  if (resolution.kind === 'authorized') return undefined;
  if (resolution.kind === 'unauthenticated') {
    return {
      type: 'https://lucidity.dev/problems/authentication-required',
      title: 'Authentication required',
      status: 401,
      code: 'AUTHENTICATION_REQUIRED',
      detail: 'Authentication is required to access this resource.',
    };
  }
  return scopeForbiddenProblem();
}

export function respond<T>(response: ApiResponse, status: number, body: T): T {
  response.status(status).type(status >= 400 ? 'application/problem+json' : 'application/json');
  return body;
}
