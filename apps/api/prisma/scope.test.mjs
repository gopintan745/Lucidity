import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const migration = readFileSync(
  new URL('../../../db/migrations/0001_initial.sql', import.meta.url),
  'utf8',
);
const schema = readFileSync(new URL('./schema.prisma', import.meta.url), 'utf8');

test('tenant owns workspaces and workspaces own projects', () => {
  assert.match(migration, /CREATE TABLE tenants \(/);
  assert.match(migration, /tenant_id UUID NOT NULL REFERENCES tenants\(id\)/);
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id\)\s+REFERENCES workspaces\(tenant_id, id\)/,
  );
  assert.match(migration, /UNIQUE \(tenant_id, workspace_id, id\)/);
});

test('projects are constrained to the same tenant and workspace', () => {
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id, project_id\)\s+REFERENCES projects\(tenant_id, workspace_id, id\)/,
  );
  assert.match(migration, /UNIQUE \(workspace_id, slug\)/);
});

test('runs and run events derive scope through their parent keys', () => {
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id, task_id\)\s+REFERENCES tasks\(tenant_id, workspace_id, id\)/,
  );
  assert.match(
    migration,
    /FOREIGN KEY \(tenant_id, workspace_id, run_id\)\s+REFERENCES runs\(tenant_id, workspace_id, id\)/,
  );
});

test('Prisma models expose the same ownership chain', () => {
  for (const model of ['Tenant', 'Workspace', 'Project', 'Task', 'Run', 'RunEvent']) {
    assert.match(schema, new RegExp(`model ${model} \\{`));
  }
  assert.match(schema, /@@unique\(\[tenantId, id\]\)/);
  assert.match(schema, /@@unique\(\[tenantId, workspaceId, id\]\)/);
  assert.match(
    schema,
    /workspace\s+Workspace\s+@relation\(fields: \[tenantId, workspaceId\], references: \[tenantId, id\]/,
  );
});
