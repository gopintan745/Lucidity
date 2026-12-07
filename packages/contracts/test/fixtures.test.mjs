import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const fixtureNames = ['task', 'event', 'tool', 'worker', 'approval'];

async function readFixture(name, suffix) {
  const url = new URL(`./fixtures/${name}.${suffix}.json`, import.meta.url);
  return JSON.parse(await readFile(url, 'utf8'));
}

function validate(value, schema, path = '$') {
  const errors = [];

  if (schema.const !== undefined && JSON.stringify(value) !== JSON.stringify(schema.const)) {
    errors.push(`${path} must equal the schema constant`);
  }

  if (
    schema.enum &&
    !schema.enum.some((candidate) => JSON.stringify(candidate) === JSON.stringify(value))
  ) {
    errors.push(`${path} must match an allowed value`);
  }

  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return [`${path} must be an object`];
    }

    for (const required of schema.required ?? []) {
      if (!(required in value)) {
        errors.push(`${path}.${required} is required`);
      }
    }

    const properties = schema.properties ?? {};
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in properties)) {
          errors.push(`${path}.${key} is not allowed`);
        }
      }
    }

    for (const [key, propertySchema] of Object.entries(properties)) {
      if (key in value) {
        errors.push(...validate(value[key], propertySchema, `${path}.${key}`));
      }
    }

    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') {
      for (const [key, propertyValue] of Object.entries(value)) {
        if (!(key in properties)) {
          errors.push(...validate(propertyValue, schema.additionalProperties, `${path}.${key}`));
        }
      }
    }
  }

  if (schema.type === 'array') {
    if (!Array.isArray(value)) {
      errors.push(`${path} must be an array`);
    } else if (schema.items) {
      value.forEach((item, index) =>
        errors.push(...validate(item, schema.items, `${path}[${index}]`)),
      );
    }
  }

  if (schema.type === 'string') {
    if (typeof value !== 'string') {
      errors.push(`${path} must be a string`);
    } else {
      if (value.length < (schema.minLength ?? 0)) {
        errors.push(`${path} is too short`);
      }
      if (
        schema.format === 'uuid' &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
      ) {
        errors.push(`${path} must be a UUID`);
      }
      if (
        schema.format === 'date-time' &&
        (!value.endsWith('Z') || Number.isNaN(Date.parse(value)))
      ) {
        errors.push(`${path} must be a UTC date-time`);
      }
    }
  }

  if (
    schema.type === 'integer' &&
    (!Number.isInteger(value) || value < (schema.minimum ?? Number.MIN_SAFE_INTEGER))
  ) {
    errors.push(`${path} must be an integer within bounds`);
  }

  if (schema.type === 'boolean' && typeof value !== 'boolean') {
    errors.push(`${path} must be a boolean`);
  }

  return errors;
}

for (const name of fixtureNames) {
  test(`${name} valid fixture satisfies its JSON Schema`, async () => {
    const [schema, valid] = await Promise.all([
      readFixture(name, 'schema'),
      readFixture(name, 'valid'),
    ]);

    assert.deepEqual(validate(valid, schema), []);
  });

  test(`${name} malformed fixture fails its JSON Schema`, async () => {
    const [schema, malformed] = await Promise.all([
      readFixture(name, 'schema'),
      readFixture(name, 'malformed'),
    ]);

    assert.notDeepEqual(validate(malformed, schema), []);
  });
}
