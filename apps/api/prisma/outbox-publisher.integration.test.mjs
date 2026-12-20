import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { PrismaClient } from '@prisma/client';
import { OutboxPublisher } from '../dist/modules/outbox/outbox.publisher.js';
import { OutboxRepository } from '../dist/modules/outbox/outbox.repository.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

async function removeTenant(tenantId) {
  await prisma.outboxEvent.deleteMany({ where: { tenantId } });
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
}

function outboxIntent(tenantId, aggregateId) {
  return {
    id: randomUUID(),
    tenantId,
    aggregateType: 'run',
    aggregateId,
    aggregateSequence: 1n,
    eventType: 'run.queued',
    schemaVersion: 1,
    payload: { taskId: aggregateId },
  };
}

test('outbox publisher rejects an unbounded batch size', () => {
  assert.throws(() => new OutboxPublisher(null, async () => {}, 101), RangeError);
});

test(
  'outbox destinations own delivery state and consumer inbox idempotency',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const eventId = randomUUID();
    const aggregateId = randomUUID();

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Outbox delivery contract test' },
      });
      const event = await prisma.outboxEvent.create({
        data: {
          id: eventId,
          tenantId,
          aggregateType: 'task',
          aggregateId,
          aggregateSequence: 1n,
          eventType: 'task.created',
          schemaVersion: 1,
          payload: { taskId: aggregateId },
        },
      });
      const first = await prisma.outboxDelivery.create({
        data: {
          tenantId,
          outboxEventId: event.id,
          destination: 'consumer:billing',
        },
      });
      const second = await prisma.outboxDelivery.create({
        data: {
          tenantId,
          outboxEventId: event.id,
          destination: 'consumer:analytics',
        },
      });

      await prisma.outboxDelivery.update({
        where: { id: first.id },
        data: {
          status: 'DISPATCHED',
          dispatchedAt: new Date(),
          attempts: 1,
        },
      });

      assert.equal(
        (await prisma.outboxDelivery.findUniqueOrThrow({ where: { id: first.id } })).status,
        'DISPATCHED',
      );
      assert.equal(
        (await prisma.outboxDelivery.findUniqueOrThrow({ where: { id: second.id } })).status,
        'PENDING',
      );

      await prisma.outboxConsumerInbox.create({
        data: { tenantId, consumerName: 'billing', eventId: event.id },
      });
      await assert.rejects(
        prisma.outboxConsumerInbox.create({
          data: { tenantId, consumerName: 'billing', eventId: event.id },
        }),
        (error) => error.code === 'P2002',
      );

      await prisma.outboxDeadLetter.create({
        data: {
          tenantId,
          deliveryId: second.id,
          outboxEventId: event.id,
          eventType: event.eventType,
          eventVersion: event.schemaVersion,
          destination: second.destination,
          payload: event.payload,
          failureCode: 'UNSUPPORTED_EVENT_TYPE_OR_VERSION',
          failureReason: 'No compatible handler is registered.',
          attempts: 1,
          failedAt: new Date(),
        },
      });
      assert.equal(
        (
          await prisma.outboxDeadLetter.findUniqueOrThrow({
            where: {
              tenantId_outboxEventId_destination: {
                tenantId,
                outboxEventId: event.id,
                destination: second.destination,
              },
            },
          })
        ).failureCode,
        'UNSUPPORTED_EVENT_TYPE_OR_VERSION',
      );
    } finally {
      await prisma.outboxDeadLetter.deleteMany({ where: { tenantId } });
      await prisma.outboxConsumerInbox.deleteMany({ where: { tenantId } });
      await prisma.outboxDelivery.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }
  },
);

test(
  'publisher polls only a bounded batch and marks each delivery once',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const repository = new OutboxRepository(prisma);

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Outbox publisher batch test' },
      });

      const eventIds = [];
      for (let index = 0; index < 3; index += 1) {
        const intent = outboxIntent(tenantId, randomUUID());
        eventIds.push(intent.id);
        await repository.enqueue(intent);
      }

      const deliveredIds = [];
      const publisher = new OutboxPublisher(
        prisma,
        async (event) => {
          deliveredIds.push(event.id);
        },
        2,
      );

      assert.deepEqual(await publisher.pollOnce(), { polled: 2, published: 2 });
      assert.deepEqual(await publisher.pollOnce(), { polled: 1, published: 1 });
      assert.deepEqual(await publisher.pollOnce(), { polled: 0, published: 0 });
      assert.equal(new Set(deliveredIds).size, 3);

      for (const id of eventIds) {
        const event = await prisma.outboxEvent.findUniqueOrThrow({ where: { id } });
        assert.ok(event.publishedAt);
        assert.equal(event.attempts, 1);
        assert.equal(event.lastError, null);
      }

      assert.equal(await repository.markPublished(eventIds[0]), false);
    } finally {
      await removeTenant(tenantId);
    }
  },
);

test(
  'run dispatch polling skips unrelated outbox event types',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const repository = new OutboxRepository(prisma);
    const unrelatedIntent = {
      ...outboxIntent(tenantId, randomUUID()),
      aggregateType: 'task',
      eventType: 'task.created',
    };
    const runIntent = outboxIntent(tenantId, randomUUID());

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Outbox event type test' },
      });
      await repository.enqueue(unrelatedIntent);
      await repository.enqueue(runIntent);

      const deliveredIds = [];
      const publisher = new OutboxPublisher(prisma, async (event) => {
        deliveredIds.push(event.id);
      });

      assert.deepEqual(await publisher.pollOnce(), { polled: 1, published: 1 });
      assert.deepEqual(deliveredIds, [runIntent.id]);
      assert.equal(
        (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: unrelatedIntent.id } }))
          .publishedAt,
        null,
      );
      assert.ok(
        (await prisma.outboxEvent.findUniqueOrThrow({ where: { id: runIntent.id } })).publishedAt,
      );
    } finally {
      await removeTenant(tenantId);
    }
  },
);

test(
  'concurrent publishers may redeliver the same row without marking it twice',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const repository = new OutboxRepository(prisma);
    const intent = outboxIntent(tenantId, randomUUID());
    const deliveredIds = [];
    let startPublishing;
    let releasePublishing;
    const publishingStarted = new Promise((resolve) => {
      startPublishing = resolve;
    });
    const publishingGate = new Promise((resolve) => {
      releasePublishing = resolve;
    });

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Outbox concurrent publisher test' },
      });
      await repository.enqueue(intent);

      const firstPublisher = new OutboxPublisher(prisma, async () => {
        startPublishing();
        await publishingGate;
      });
      const firstPoll = firstPublisher.pollOnce();
      await publishingStarted;

      const secondPublisher = new OutboxPublisher(prisma, async () => {
        deliveredIds.push(intent.id);
      });
      assert.deepEqual(await secondPublisher.pollOnce(), { polled: 1, published: 1 });

      releasePublishing();
      assert.deepEqual(await firstPoll, { polled: 1, published: 0 });
      assert.deepEqual(deliveredIds, [intent.id]);
      const event = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: intent.id } });
      assert.ok(event.publishedAt);
      assert.equal(event.attempts, 1);
    } finally {
      releasePublishing();
      await removeTenant(tenantId);
    }
  },
);

test(
  'publisher restart safely retries an event after an ambiguous delivery',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const repository = new OutboxRepository(prisma);
    const intent = outboxIntent(tenantId, randomUUID());
    const deliveredIds = [];

    try {
      await prisma.tenant.create({
        data: { id: tenantId, slug: tenantId, displayName: 'Outbox publisher retry test' },
      });
      await repository.enqueue(intent);

      const firstPublisher = new OutboxPublisher(prisma, async (event) => {
        deliveredIds.push(event.id);
        throw new Error('transport acknowledgement lost after delivery');
      });

      await assert.rejects(firstPublisher.pollOnce(), /transport acknowledgement lost/);

      const pendingEvent = await prisma.outboxEvent.findUniqueOrThrow({
        where: { id: intent.id },
      });
      assert.equal(pendingEvent.publishedAt, null);
      assert.equal(pendingEvent.attempts, 1);
      assert.equal(pendingEvent.lastError, 'publish failed');

      const restartedPublisher = new OutboxPublisher(prisma, async (event) => {
        deliveredIds.push(event.id);
      });
      assert.deepEqual(await restartedPublisher.pollOnce(), { polled: 1, published: 1 });
      assert.deepEqual(deliveredIds, [intent.id, intent.id]);

      const publishedEvent = await prisma.outboxEvent.findUniqueOrThrow({
        where: { id: intent.id },
      });
      assert.ok(publishedEvent.publishedAt);
      assert.equal(publishedEvent.attempts, 2);
      assert.equal(publishedEvent.lastError, null);
    } finally {
      await removeTenant(tenantId);
    }
  },
);
