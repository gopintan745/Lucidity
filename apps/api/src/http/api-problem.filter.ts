import {
  Catch,
  HttpException,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';

interface ApiResponse {
  status(code: number): this;
  type(contentType: string): this;
  json(body: unknown): this;
}

interface ProblemDefinition {
  readonly type: string;
  readonly title: string;
  readonly code: string;
  readonly detail: string;
}

function problemForStatus(status: number): {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly detail: string;
} {
  const problems: Record<number, ProblemDefinition> = {
    400: {
      type: 'https://lucidity.dev/problems/request-invalid',
      title: 'Invalid request',
      code: 'REQUEST_INVALID',
      detail: 'The request could not be processed.',
    },
    401: {
      type: 'https://lucidity.dev/problems/authentication-required',
      title: 'Authentication required',
      code: 'AUTHENTICATION_REQUIRED',
      detail: 'Authentication is required to access this resource.',
    },
    403: {
      type: 'https://lucidity.dev/problems/scope-forbidden',
      title: 'Access denied',
      code: 'SCOPE_FORBIDDEN',
      detail: 'The requested workspace is not available to this actor.',
    },
    404: {
      type: 'https://lucidity.dev/problems/not-found',
      title: 'Not found',
      code: 'NOT_FOUND',
      detail: 'The requested resource was not found.',
    },
    405: {
      type: 'https://lucidity.dev/problems/method-not-allowed',
      title: 'Method not allowed',
      code: 'METHOD_NOT_ALLOWED',
      detail: 'The HTTP method is not supported for this resource.',
    },
  };
  const known = problems[status];
  if (known) return { ...known, status };
  return {
    type: 'https://lucidity.dev/problems/internal-error',
    title: 'Internal server error',
    status,
    code: 'INTERNAL_ERROR',
    detail: 'An unexpected error occurred.',
  };
}

@Catch()
export class ApiProblemFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiProblemFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<ApiResponse>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500) {
      const error = exception instanceof Error ? exception : new Error(String(exception));
      this.logger.error('Unhandled API request error', error.stack);
    }

    response.status(status).type('application/problem+json').json(problemForStatus(status));
  }
}
