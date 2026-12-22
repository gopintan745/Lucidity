import { Module, type DynamicModule } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

import {
  API_ACTOR_CONTEXT_RESOLVER,
  API_PRISMA_CLIENT,
  FailClosedApiActorContextResolver,
  type ApiActorContextResolver,
} from './api-actor-context.js';
import {
  API_QUEUE_READINESS,
  HealthController,
  type QueueReadinessCheck,
} from './health.controller.js';
import { RunsController } from './runs.controller.js';
import { TasksController } from './tasks.controller.js';

export interface ApiModuleOptions {
  readonly prisma: PrismaClient;
  readonly actorContextResolver?: ApiActorContextResolver;
  readonly queueReadiness?: QueueReadinessCheck;
}

@Module({
  controllers: [HealthController, TasksController, RunsController],
})
export class ApiModule {
  static register(options: ApiModuleOptions): DynamicModule {
    return {
      module: ApiModule,
      providers: [
        { provide: API_PRISMA_CLIENT, useValue: options.prisma },
        {
          provide: API_ACTOR_CONTEXT_RESOLVER,
          useValue: options.actorContextResolver ?? new FailClosedApiActorContextResolver(),
        },
        {
          provide: API_QUEUE_READINESS,
          useValue:
            options.queueReadiness ??
            (async () => {
              throw new Error('Queue readiness check is not configured');
            }),
        },
      ],
    };
  }
}
