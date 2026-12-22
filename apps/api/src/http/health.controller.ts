import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

import { API_PRISMA_CLIENT } from './api-actor-context.js';
import type { ApiResponse } from './api-response.js';

export type DependencyReadiness = 'available' | 'unavailable';

export type QueueReadinessCheck = () => Promise<void>;

export const API_QUEUE_READINESS = Symbol('API_QUEUE_READINESS');

export interface ReadinessResponse {
  readonly status: 'ready' | 'not_ready';
  readonly dependencies: {
    readonly database: DependencyReadiness;
    readonly queue: DependencyReadiness;
  };
}

const READINESS_PROBE_TIMEOUT_MS = 1_000;

async function withProbeTimeout<T>(probe: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('Readiness dependency probe timed out')),
      READINESS_PROBE_TIMEOUT_MS,
    );
  });

  return Promise.race([probe, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

@Controller()
export class HealthController {
  constructor(
    @Inject(API_PRISMA_CLIENT) private readonly prisma: PrismaClient,
    @Inject(API_QUEUE_READINESS) private readonly checkQueue: QueueReadinessCheck,
  ) {}

  @Get('health')
  getHealth(): { readonly status: 'ok'; readonly service: 'api' } {
    return { status: 'ok', service: 'api' };
  }

  @Get('ready')
  async getReadiness(
    @Res({ passthrough: true }) response: ApiResponse,
  ): Promise<ReadinessResponse> {
    const [databaseResult, queueResult] = await Promise.allSettled([
      withProbeTimeout(Promise.resolve().then(() => this.prisma.$queryRaw`SELECT 1`)),
      withProbeTimeout(Promise.resolve().then(() => this.checkQueue())),
    ]);
    const database: DependencyReadiness =
      databaseResult.status === 'fulfilled' ? 'available' : 'unavailable';
    const queue: DependencyReadiness =
      queueResult.status === 'fulfilled' ? 'available' : 'unavailable';
    const ready = database === 'available' && queue === 'available';

    response.status(ready ? 200 : 503);
    return {
      status: ready ? 'ready' : 'not_ready',
      dependencies: { database, queue },
    };
  }
}
