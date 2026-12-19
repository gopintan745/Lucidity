import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { PrismaClient } from '@prisma/client';
import { RunCheckpointRepository } from '../dist/modules/runs/run-checkpoint.repository.js';
import { RunEventRepository } from '../dist/modules/events/run-event.repository.js';
import { RunRepository } from '../dist/modules/runs/run.repository.js';
import { RunStepRepository } from '../dist/modules/runs/run-step.repository.js';
import { TaskRepository } from '../dist/modules/tasks/task.repository.js';

const prisma = new PrismaClient();

test.after(async () => {
  await prisma.$disconnect();
});

test(
  'task and run repositories enforce scope and compare-and-set statuses',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const tenantId = randomUUID();
    const workspaceId = randomUUID();
    const taskId = randomUUID();
    const runId = randomUUID();
    const taskRepository = new TaskRepository(prisma);
    const runRepository = new RunRepository(prisma);
    const stepRepository = new RunStepRepository(prisma);
    const checkpointRepository = new RunCheckpointRepository(prisma);
    const eventRepository = new RunEventRepository(prisma);

    await prisma.tenant.create({
      data: { id: tenantId, slug: tenantId, displayName: 'Repository integration test' },
    });
    await prisma.workspace.create({
      data: { id: workspaceId, tenantId, name: 'Repository integration workspace' },
    });

    const task = await taskRepository.create({
      id: taskId,
      tenantId,
      workspaceId,
      createdBy: randomUUID(),
      profileId: 'test',
      userMessage: 'repository integration task',
      placement: 'LOCAL',
    });

    assert.equal(task.id, taskId);
    assert.equal((await taskRepository.findScoped({ tenantId, workspaceId, taskId }))?.id, taskId);
    assert.equal(
      await taskRepository.findScoped({
        tenantId,
        workspaceId: randomUUID(),
        taskId,
      }),
      null,
    );
    assert.equal(
      await taskRepository.updateStatus({ tenantId, workspaceId, taskId }, 'QUEUED', 'ACTIVE'),
      true,
    );
    assert.equal(
      await taskRepository.updateStatus({ tenantId, workspaceId, taskId }, 'QUEUED', 'FAILED'),
      false,
    );

    const run = await runRepository.create({
      id: runId,
      tenantId,
      workspaceId,
      taskId,
      attempt: 1,
      placement: 'LOCAL',
      agentVersion: 'agent-1',
      policySnapshot: { version: 'policy-1', rules: {} },
    });

    assert.equal(run.id, runId);
    assert.equal((await runRepository.findScoped({ tenantId, workspaceId, runId }))?.id, runId);
    assert.equal(
      await runRepository.findScoped({
        tenantId,
        workspaceId: randomUUID(),
        runId,
      }),
      null,
    );
    assert.equal(
      await runRepository.updateStatus({ tenantId, workspaceId, runId }, 'QUEUED', 'PROVISIONING'),
      true,
    );
    assert.equal(
      await runRepository.updateStatus({ tenantId, workspaceId, runId }, 'QUEUED', 'RUNNING'),
      false,
    );

    const stepId = randomUUID();
    const stepScope = { tenantId, workspaceId, runId, stepId };
    const step = await stepRepository.create({
      id: stepId,
      tenantId,
      workspaceId,
      runId,
      sequence: 1,
      attempt: 1,
      kind: 'MODEL',
      inputRef: 'object://inputs/step-1',
    });

    assert.equal(step.id, stepId);
    assert.equal((await stepRepository.findScoped(stepScope))?.id, stepId);
    assert.equal(await stepRepository.findScoped({ ...stepScope, tenantId: randomUUID() }), null);
    assert.deepEqual(await stepRepository.listForRun({ tenantId, workspaceId, runId }), [step]);
    assert.equal(await stepRepository.updateStatus(stepScope, 'PENDING', 'RUNNING'), true);
    assert.equal(await stepRepository.updateStatus(stepScope, 'PENDING', 'FAILED'), false);

    const checkpointId = randomUUID();
    const checkpointScope = { tenantId, workspaceId, runId, checkpointId };
    const checkpoint = await checkpointRepository.create({
      id: checkpointId,
      tenantId,
      workspaceId,
      runId,
      version: 1,
      step: 1,
      contentRef: 'object://checkpoints/run-1/step-1',
      contentHash: Buffer.from('checkpoint-content-hash'),
    });

    assert.equal((await checkpointRepository.findScoped(checkpointScope))?.id, checkpointId);
    assert.equal(
      await checkpointRepository.findScoped({ ...checkpointScope, workspaceId: randomUUID() }),
      null,
    );
    assert.deepEqual(await checkpointRepository.listForRun({ tenantId, workspaceId, runId }), [
      checkpoint,
    ]);

    const event = {
      id: randomUUID(),
      tenantId,
      workspaceId,
      runId,
      sequence: 1n,
      type: 'run.queued',
      schemaVersion: 1,
      occurredAt: new Date(),
      traceId: 'repository-integration-test',
      data: { placement: 'local' },
    };

    assert.equal((await eventRepository.append(event)).id, event.id);
    await assert.rejects(
      eventRepository.append({ ...event, sequence: 2n }),
      (error) => error.code === 'P2002',
    );
    await assert.rejects(
      eventRepository.append({ ...event, id: randomUUID(), sequence: 1n }),
      (error) => error.code === 'P2002',
    );
  },
);
