import type { IncomingMessage } from 'node:http';

import {
  Body,
  Controller,
  Get,
  Inject,
  Logger,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

import {
  API_ACTOR_CONTEXT_RESOLVER,
  API_PRISMA_CLIENT,
  type ApiActorContextResolver,
} from './api-actor-context.js';
import { authorizationProblem, respond, type ApiResponse } from './api-response.js';
import { handleCancelRunHttp } from '../modules/tasks/cancel-run.http.js';
import { handleGetRunHttp } from '../modules/tasks/task-detail.http.js';
import { prepareRunEventStream, selectRunEventCursor } from '../modules/events/run-event.http.js';
import { streamRunEvents } from '../modules/events/run-event.stream.js';

interface SseResponse extends ApiResponse {
  readonly destroyed: boolean;
  readonly writableEnded: boolean;
  readonly writableNeedDrain: boolean;
  json(body: unknown): this;
  setHeader(name: string, value: string): this;
  flushHeaders(): void;
  write(chunk: string): boolean;
  end(): void;
  on(event: string, listener: () => void): this;
  once(event: string, listener: () => void): this;
  removeListener(event: string, listener: () => void): this;
}

function waitForSseDrain(response: SseResponse, signal: AbortSignal): Promise<void> {
  if (signal.aborted || response.destroyed || !response.writableNeedDrain) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const finish = () => {
      response.removeListener('drain', finish);
      response.removeListener('close', finish);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    response.once('drain', finish);
    response.once('close', finish);
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted || response.destroyed || !response.writableNeedDrain) finish();
  });
}

@Controller('v1/runs')
export class RunsController {
  private readonly logger = new Logger(RunsController.name);

  constructor(
    @Inject(API_PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Inject(API_ACTOR_CONTEXT_RESOLVER)
    private readonly actorContextResolver: ApiActorContextResolver,
  ) {}

  @Get(':runId')
  async getRun(
    @Req() request: IncomingMessage,
    @Param('runId') runId: string,
    @Res({ passthrough: true }) response: ApiResponse,
  ): Promise<unknown> {
    const resolution = await this.actorContextResolver.resolve(request);
    const authorizationError = authorizationProblem(resolution);
    if (authorizationError) {
      return respond(response, authorizationError.status, authorizationError);
    }
    if (resolution.kind !== 'authorized') {
      throw new Error('Authorized actor context was not returned');
    }

    const result = await handleGetRunHttp(this.prisma, {
      ...resolution.context,
      runId,
    });
    return respond(response, result.status, result.body);
  }

  @Post(':runId/cancel')
  async cancelRun(
    @Req() request: IncomingMessage,
    @Param('runId') runId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: ApiResponse,
  ): Promise<unknown> {
    const resolution = await this.actorContextResolver.resolve(request);
    const authorizationError = authorizationProblem(resolution);
    if (authorizationError) {
      return respond(response, authorizationError.status, authorizationError);
    }
    if (resolution.kind !== 'authorized') {
      throw new Error('Authorized actor context was not returned');
    }

    const result = await handleCancelRunHttp(this.prisma, resolution.context, runId, body);
    return respond(response, result.status, result.body);
  }

  @Get(':runId/events')
  async streamEvents(
    @Req() request: IncomingMessage,
    @Param('runId') runId: string,
    @Query('after') after: string | string[] | undefined,
    @Res() response: SseResponse,
  ): Promise<void> {
    const resolution = await this.actorContextResolver.resolve(request);
    const authorizationError = authorizationProblem(resolution);
    if (authorizationError) {
      response
        .status(authorizationError.status)
        .type('application/problem+json')
        .json(authorizationError);
      return;
    }
    if (resolution.kind !== 'authorized') {
      throw new Error('Authorized actor context was not returned');
    }

    const cursor = selectRunEventCursor(request.headers['last-event-id'], after);
    if (!cursor.ok) {
      response.status(400).type('application/problem+json').json(cursor.problem);
      return;
    }

    const preparation = await prepareRunEventStream(
      this.prisma,
      resolution.context,
      runId,
      cursor.cursorId,
    );
    if (preparation.status !== 200) {
      response.status(preparation.status).type('application/problem+json').json(preparation.body);
      return;
    }

    response.status(200);
    response.setHeader('content-type', 'text/event-stream; charset=utf-8');
    response.setHeader('cache-control', 'no-cache, no-transform');
    response.setHeader('connection', 'keep-alive');
    response.setHeader('x-accel-buffering', 'no');
    response.flushHeaders();

    const abortController = new AbortController();
    response.on('close', () => abortController.abort());
    try {
      await streamRunEvents(
        this.prisma,
        preparation.scope,
        preparation.afterSequence,
        abortController.signal,
        async (frame) => {
          if (abortController.signal.aborted) return;
          if (!response.write(frame)) {
            await waitForSseDrain(response, abortController.signal);
          }
        },
      );
    } catch (error) {
      if (!abortController.signal.aborted) {
        const cause = error instanceof Error ? error : new Error(String(error));
        this.logger.error('Run event SSE stream failed', cause.stack);
        if (!response.destroyed && !response.writableEnded) response.end();
      }
    }
  }
}
