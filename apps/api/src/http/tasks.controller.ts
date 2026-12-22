import type { IncomingMessage } from 'node:http';

import { Body, Controller, Get, Inject, Param, Post, Req, Res } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

import {
  API_ACTOR_CONTEXT_RESOLVER,
  API_PRISMA_CLIENT,
  type ApiActorContextResolver,
} from './api-actor-context.js';
import {
  authorizationProblem,
  respond,
  scopeForbiddenProblem,
  type ApiResponse,
} from './api-response.js';
import { handleCreateTaskHttp } from '../modules/tasks/create-task.http.js';
import { handleGetTaskHttp } from '../modules/tasks/task-detail.http.js';
import { validateCreateTaskInput } from '../modules/tasks/create-task.validator.js';

@Controller('v1/tasks')
export class TasksController {
  constructor(
    @Inject(API_PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Inject(API_ACTOR_CONTEXT_RESOLVER)
    private readonly actorContextResolver: ApiActorContextResolver,
  ) {}

  @Post()
  async createTask(
    @Req() request: IncomingMessage,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: ApiResponse,
  ): Promise<unknown> {
    const validation = validateCreateTaskInput(body);
    if (!validation.ok) return respond(response, 400, validation.problem);

    const resolution = await this.actorContextResolver.resolve(
      request,
      validation.value.workspaceId,
    );
    const authorizationError = authorizationProblem(resolution);
    if (authorizationError) {
      return respond(response, authorizationError.status, authorizationError);
    }
    if (resolution.kind !== 'authorized') {
      throw new Error('Authorized actor context was not returned');
    }
    if (resolution.context.workspaceId !== validation.value.workspaceId) {
      const forbidden = scopeForbiddenProblem();
      return respond(response, forbidden.status, forbidden);
    }

    const result = await handleCreateTaskHttp(
      this.prisma,
      {
        tenantId: resolution.context.tenantId,
        actorId: resolution.context.actorId,
      },
      body,
    );
    return respond(response, result.status, result.body);
  }

  @Get(':taskId')
  async getTask(
    @Req() request: IncomingMessage,
    @Param('taskId') taskId: string,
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

    const result = await handleGetTaskHttp(this.prisma, {
      ...resolution.context,
      taskId,
    });
    return respond(response, result.status, result.body);
  }
}
