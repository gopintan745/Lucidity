import { PrismaClient } from '@prisma/client';
import { pathToFileURL } from 'node:url';

export const developmentFixtures = {
  tenant: {
    id: '00000000-0000-4000-8000-000000000001',
    slug: 'lucidity-development',
    displayName: 'Lucidity Development',
  },
  workspace: {
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Development',
  },
  project: {
    id: '00000000-0000-4000-8000-000000000003',
    slug: 'sample',
    name: 'Sample Project',
  },
};

const fixtureTimestamp = new Date('2026-01-01T00:00:00.000Z');
const localHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function assertLocalDevelopmentDatabase(databaseUrl = process.env.DATABASE_URL) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Development fixtures cannot be seeded in production');
  }

  if (!databaseUrl) {
    throw new Error('DATABASE_URL must be set to seed development fixtures');
  }

  let hostname;
  try {
    hostname = new URL(databaseUrl).hostname;
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL URL');
  }

  if (!localHosts.has(hostname)) {
    throw new Error('Development fixtures are restricted to a local PostgreSQL database');
  }
}

export async function seedDevelopmentFixtures(database) {
  assertLocalDevelopmentDatabase();

  await database.$transaction(async (transaction) => {
    const tenant = developmentFixtures.tenant;
    await transaction.tenant.upsert({
      where: { id: tenant.id },
      create: {
        ...tenant,
        createdAt: fixtureTimestamp,
        updatedAt: fixtureTimestamp,
      },
      update: {
        ...tenant,
        createdAt: fixtureTimestamp,
        updatedAt: fixtureTimestamp,
      },
    });

    const workspace = developmentFixtures.workspace;
    await transaction.workspace.upsert({
      where: { id: workspace.id },
      create: {
        ...workspace,
        tenantId: tenant.id,
        createdAt: fixtureTimestamp,
        updatedAt: fixtureTimestamp,
      },
      update: {
        ...workspace,
        tenantId: tenant.id,
        createdAt: fixtureTimestamp,
        updatedAt: fixtureTimestamp,
      },
    });

    const project = developmentFixtures.project;
    await transaction.project.upsert({
      where: { id: project.id },
      create: {
        ...project,
        tenantId: tenant.id,
        workspaceId: workspace.id,
        createdAt: fixtureTimestamp,
        updatedAt: fixtureTimestamp,
      },
      update: {
        ...project,
        tenantId: tenant.id,
        workspaceId: workspace.id,
        createdAt: fixtureTimestamp,
        updatedAt: fixtureTimestamp,
      },
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const prisma = new PrismaClient();
  try {
    await seedDevelopmentFixtures(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
