import type { IncomingMessage } from 'node:http';

export interface ApiActorContext {
  readonly tenantId: string;
  readonly actorId: string;
  readonly workspaceId: string;
}

export type ApiActorContextResolution =
  | { readonly kind: 'authorized'; readonly context: ApiActorContext }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'forbidden' };

export interface ApiActorContextResolver {
  resolve(
    request: IncomingMessage,
    requestedWorkspaceId?: string,
  ): Promise<ApiActorContextResolution>;
}

export const API_ACTOR_CONTEXT_RESOLVER = Symbol('API_ACTOR_CONTEXT_RESOLVER');
export const API_PRISMA_CLIENT = Symbol('API_PRISMA_CLIENT');

export class FailClosedApiActorContextResolver implements ApiActorContextResolver {
  async resolve(): Promise<ApiActorContextResolution> {
    return { kind: 'unauthenticated' };
  }
}
