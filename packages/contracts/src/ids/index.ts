const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utcTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

declare const uuidBrand: unique symbol;
declare const utcTimestampBrand: unique symbol;

export type UUID = string & { readonly [uuidBrand]: 'UUID' };
export type UtcTimestamp = string & { readonly [utcTimestampBrand]: 'UtcTimestamp' };

export function isUuid(value: unknown): value is UUID {
  return typeof value === 'string' && uuidPattern.test(value);
}

export function parseUuid(value: string): UUID {
  if (!isUuid(value)) {
    throw new TypeError(`Invalid UUID: ${value}`);
  }

  return value.toLowerCase() as UUID;
}

export function newUuid(): UUID {
  return globalThis.crypto.randomUUID() as UUID;
}

function isValidUtcDate(value: string): boolean {
  if (!utcTimestampPattern.test(value)) {
    return false;
  }

  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/);

  if (!match) {
    return false;
  }

  const [, year, month, day, hour, minute, second, fraction = ''] = match;
  const milliseconds = Number(fraction.slice(0, 3).padEnd(3, '0'));
  const date = new Date(0);

  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  date.setUTCHours(Number(hour), Number(minute), Number(second), milliseconds);

  return (
    date.getUTCFullYear() === Number(year) &&
    date.getUTCMonth() === Number(month) - 1 &&
    date.getUTCDate() === Number(day) &&
    date.getUTCHours() === Number(hour) &&
    date.getUTCMinutes() === Number(minute) &&
    date.getUTCSeconds() === Number(second) &&
    date.getUTCMilliseconds() === milliseconds
  );
}

export function isUtcTimestamp(value: unknown): value is UtcTimestamp {
  return typeof value === 'string' && isValidUtcDate(value);
}

export function parseUtcTimestamp(value: string): UtcTimestamp {
  if (!isUtcTimestamp(value)) {
    throw new TypeError(`Invalid UTC timestamp: ${value}`);
  }

  return value as UtcTimestamp;
}

export function toUtcTimestamp(value: Date): UtcTimestamp {
  if (Number.isNaN(value.getTime())) {
    throw new RangeError('Cannot create a UTC timestamp from an invalid date');
  }

  return value.toISOString() as UtcTimestamp;
}

export function nowUtcTimestamp(): UtcTimestamp {
  return toUtcTimestamp(new Date());
}
