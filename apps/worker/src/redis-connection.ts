export function redisConnection(redisUrl: string) {
  const url = new URL(redisUrl);
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    throw new TypeError('REDIS_URL must use the redis: or rediss: protocol');
  }

  const database = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0;
  const port = url.port ? Number(url.port) : 6379;
  if (!url.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('REDIS_URL must contain a valid host and port');
  }
  if (!Number.isInteger(database) || database < 0) {
    throw new TypeError('REDIS_URL path must contain a non-negative database number');
  }

  return {
    host: url.hostname,
    port,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: database,
    tls: url.protocol === 'rediss:' ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}
