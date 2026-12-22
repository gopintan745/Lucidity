import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';

const apiDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const schemaPath = join(apiDirectory, 'openapi', 'openapi.json');
const fixtureDirectory = join(apiDirectory, 'openapi', 'fixtures');
const checkOnly = process.argv.includes('--check');

function safeName(value) {
  return value.replace(/[^a-zA-Z0-9._-]/g, '-');
}

function resolveReference(document, reference) {
  if (!reference.startsWith('#/')) {
    throw new Error(`External OpenAPI references are not supported: ${reference}`);
  }
  return reference
    .slice(2)
    .split('/')
    .reduce(
      (current, segment) => current?.[segment.replaceAll('~1', '/').replaceAll('~0', '~')],
      document,
    );
}

function validateReferences(document) {
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.$ref === 'string' && resolveReference(document, value.$ref) === undefined) {
      throw new Error(`Unresolved OpenAPI reference: ${value.$ref}`);
    }
    for (const child of Object.values(value)) visit(child);
  }
  visit(document);
}

function exampleValue(examples, key) {
  if (!examples || !(key in examples)) return undefined;
  const example = examples[key];
  return example && typeof example === 'object' && 'value' in example ? example.value : example;
}

function operationPath(path, operation, document) {
  return path.replace(/\{([^}]+)\}/g, (_match, parameterName) => {
    const parameter = operation.parameters
      ?.map((candidate) =>
        candidate.$ref ? resolveReference(document, candidate.$ref) : candidate,
      )
      .find((candidate) => candidate.in === 'path' && candidate.name === parameterName);
    if (!parameter || parameter.example === undefined) {
      throw new Error(`Missing path parameter example for ${parameterName}`);
    }
    return String(parameter.example);
  });
}

function operationParameters(operation, document) {
  const headers = {};
  const query = {};
  for (const candidate of operation.parameters ?? []) {
    const parameter = candidate.$ref ? resolveReference(document, candidate.$ref) : candidate;
    if (parameter.in === 'header' || parameter.in === 'query') {
      const example =
        parameter.example ??
        exampleValue(parameter.examples, Object.keys(parameter.examples ?? {})[0]);
      if (example !== undefined) {
        (parameter.in === 'header' ? headers : query)[parameter.name] = example;
      }
    }
  }
  return { headers, query };
}

function makeFixtures(document) {
  const fixtures = new Map();

  for (const [path, pathItem] of Object.entries(document.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!operation || typeof operation !== 'object' || !operation.operationId) continue;
      const operationName = safeName(operation.operationId);
      const concretePath = operationPath(path, operation, document);
      const parameters = operationParameters(operation, document);
      const requestContent = operation.requestBody
        ? operation.requestBody.$ref
          ? resolveReference(document, operation.requestBody.$ref)
          : operation.requestBody
        : undefined;

      if (requestContent) {
        for (const [contentType, mediaType] of Object.entries(requestContent.content ?? {})) {
          for (const name of Object.keys(mediaType.examples ?? {})) {
            const fixture = {
              operationId: operation.operationId,
              kind: 'request',
              method: method.toUpperCase(),
              path: concretePath,
              headers: parameters.headers,
              query: parameters.query,
              contentType,
              body: exampleValue(mediaType.examples, name),
            };
            fixtures.set(
              `${operationName}.request.${safeName(name)}.json`,
              `${JSON.stringify(fixture, null, 2)}\n`,
            );
          }
        }
      } else {
        const fixture = {
          operationId: operation.operationId,
          kind: 'request',
          method: method.toUpperCase(),
          path: concretePath,
          headers: parameters.headers,
          query: parameters.query,
        };
        fixtures.set(
          `${operationName}.request.example.json`,
          `${JSON.stringify(fixture, null, 2)}\n`,
        );
      }

      for (const [statusCode, candidate] of Object.entries(operation.responses ?? {})) {
        const response = candidate.$ref ? resolveReference(document, candidate.$ref) : candidate;
        for (const [contentType, mediaType] of Object.entries(response.content ?? {})) {
          for (const name of Object.keys(mediaType.examples ?? {})) {
            const fixture = {
              operationId: operation.operationId,
              kind: 'response',
              status: Number(statusCode),
              contentType,
              body: exampleValue(mediaType.examples, name),
            };
            fixtures.set(
              `${operationName}.response.${safeName(statusCode)}.${safeName(name)}.json`,
              `${JSON.stringify(fixture, null, 2)}\n`,
            );
          }
        }
      }
    }
  }
  return fixtures;
}

const document = JSON.parse(await readFile(schemaPath, 'utf8'));
validateReferences(document);
const fixtures = makeFixtures(document);
const formattingOptions = (await prettier.resolveConfig(schemaPath)) ?? {};
await mkdir(fixtureDirectory, { recursive: true });
const currentFiles = new Set(await readdir(fixtureDirectory));
const expectedFiles = new Set(fixtures.keys());
const staleFiles = [...currentFiles].filter(
  (file) => file.endsWith('.json') && !expectedFiles.has(file),
);
const stale = [];

for (const [filename, rawContent] of fixtures) {
  const content = await prettier.format(rawContent, {
    ...formattingOptions,
    parser: 'json',
  });
  const target = join(fixtureDirectory, filename);
  if (checkOnly) {
    let existing;
    try {
      existing = await readFile(target, 'utf8');
    } catch {
      stale.push(relative(apiDirectory, target));
      continue;
    }
    if (existing !== content) stale.push(relative(apiDirectory, target));
  } else {
    await writeFile(target, content, 'utf8');
  }
}

if (checkOnly && (stale.length || staleFiles.length)) {
  const changed = [
    ...stale,
    ...staleFiles.map((filename) => relative(apiDirectory, join(fixtureDirectory, filename))),
  ];
  throw new Error(
    `OpenAPI fixtures are stale; run pnpm --filter @lucidity-runtime/api fixtures:generate\n${changed.join('\n')}`,
  );
}

if (checkOnly) {
  console.log(`OpenAPI fixtures are current (${fixtures.size} files).`);
} else {
  console.log(`Generated ${fixtures.size} OpenAPI request/response fixtures.`);
}
