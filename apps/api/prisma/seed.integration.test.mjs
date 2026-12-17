import assert from 'node:assert/strict';
import test from 'node:test';

import { PrismaClient } from '@prisma/client';
import {
  assertLocalDevelopmentDatabase,
  developmentFixtures,
  seedDevelopmentFixtures,
} from './seed.mjs';

const prisma = new PrismaClient();

test('development fixtures reject non-local database URLs', () => {
  assert.throws(
    () => assertLocalDevelopmentDatabase('postgresql://user:password@db.example.test/app'),
    /restricted to a local PostgreSQL database/,
  );
});

test.after(async () => {
  await prisma.$disconnect();
});

test(
  'development fixtures remain identical when seeded repeatedly',
  { skip: !process.env.DATABASE_URL },
  async () => {
    await seedDevelopmentFixtures(prisma);
    const firstSeed = await readFixtures();

    await seedDevelopmentFixtures(prisma);
    const secondSeed = await readFixtures();

    assert.deepEqual(secondSeed, firstSeed);
    assert.equal(firstSeed.tenant.slug, developmentFixtures.tenant.slug);
    assert.equal(firstSeed.workspace.name, developmentFixtures.workspace.name);
    assert.equal(firstSeed.project.slug, developmentFixtures.project.slug);
  },
);

async function readFixtures() {
  const tenant = await prisma.tenant.findUniqueOrThrow({
    where: { id: developmentFixtures.tenant.id },
  });
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: developmentFixtures.workspace.id },
  });
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: developmentFixtures.project.id },
  });

  return { tenant, workspace, project };
}
