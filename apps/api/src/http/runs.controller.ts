import type { IncomingMessage } from 'node:http';

import { Body, Controller, Get, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

import {
  API_ACTOR_CONTEXT_RESOLVER,
  API_PRISMA_CLIENT,
  type ApiActorContextResolver,
} from './api-actor-context.js';
import { authorizationProblem, respond, type ApiResponse } from './api-response.js';
import { handleCancelRunHttp } from '../modules/tasks/cancel-run.http.js';
import { handleGetRunHttp } from '../modules/tasks/task-detail.http.js';

@Controller('v1/runs')
export class RunsController {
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
}
