export interface ApiConfig {
  apiPort: number;
  databaseUrl: string;
  redisUrl: string;
  objectStoreEndpoint: string;
  objectStoreBucket: string;
  objectStoreRegion: string;
  objectStoreAccessKey: string;
  objectStoreSecretKey: string;
}

const requiredVariables = [
  'DATABASE_URL',
  'REDIS_URL',
  'OBJECT_STORE_ENDPOINT',
  'OBJECT_STORE_BUCKET',
  'OBJECT_STORE_REGION',
  'OBJECT_STORE_ACCESS_KEY',
  'OBJECT_STORE_SECRET_KEY',
] as const;

function requiredValue(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();

  if (!value) {
    throw new Error(`Configuration error: missing required environment variable ${name}`);
  }

  return value;
}

function requiredUrl(env: NodeJS.ProcessEnv, name: string): string {
  const value = requiredValue(env, name);

  try {
    new URL(value);
  } catch {
    throw new Error(`Configuration error: ${name} must be a valid URL`);
  }

  return value;
}

function parsePort(value: string): number {
  const port = Number(value);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Configuration error: API_PORT must be an integer between 1 and 65535');
  }

  return port;
}

export function loadApiConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const missing = requiredVariables.filter((name) => !env[name]?.trim());

  if (missing.length > 0) {
    throw new Error(
      `Configuration error: missing required environment variables: ${missing.join(', ')}`,
    );
  }

  return {
    apiPort: parsePort(env.API_PORT?.trim() || '3000'),
    databaseUrl: requiredUrl(env, 'DATABASE_URL'),
    redisUrl: requiredUrl(env, 'REDIS_URL'),
    objectStoreEndpoint: requiredUrl(env, 'OBJECT_STORE_ENDPOINT'),
    objectStoreBucket: requiredValue(env, 'OBJECT_STORE_BUCKET'),
    objectStoreRegion: requiredValue(env, 'OBJECT_STORE_REGION'),
    objectStoreAccessKey: requiredValue(env, 'OBJECT_STORE_ACCESS_KEY'),
    objectStoreSecretKey: requiredValue(env, 'OBJECT_STORE_SECRET_KEY'),
  };
}
