import type { JsonValue } from '../run/index.js';
import type { Placement } from '../index.js';

export type ToolRisk = 'low' | 'medium' | 'high';

export interface ToolDescriptor {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly inputSchema: JsonValue;
  readonly outputSchema: JsonValue;
  readonly requiredCapabilities: readonly string[];
  readonly placement: Placement;
  readonly risk: ToolRisk;
  readonly timeoutMs: number;
  readonly idempotent: boolean;
}

export type ToolDefinition = ToolDescriptor;

function isJsonValue(value: unknown): value is JsonValue {
  if (
    value === null ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'string'
  ) {
    return true;
  }

  if (Array.isArray(value)) {
    return Object.keys(value).length === value.length && value.every(isJsonValue);
  }

  if (typeof value === 'object' && value !== null) {
    return (
      Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(isJsonValue)
    );
  }

  return false;
}

export function isToolDescriptor(value: unknown): value is ToolDescriptor {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const descriptor = value as Record<string, unknown>;

  return (
    typeof descriptor.id === 'string' &&
    descriptor.id.length > 0 &&
    typeof descriptor.name === 'string' &&
    descriptor.name.length > 0 &&
    typeof descriptor.version === 'string' &&
    descriptor.version.length > 0 &&
    typeof descriptor.description === 'string' &&
    descriptor.description.length > 0 &&
    isJsonValue(descriptor.inputSchema) &&
    isJsonValue(descriptor.outputSchema) &&
    Array.isArray(descriptor.requiredCapabilities) &&
    Object.keys(descriptor.requiredCapabilities).length ===
      descriptor.requiredCapabilities.length &&
    descriptor.requiredCapabilities.every(
      (capability) => typeof capability === 'string' && capability.length > 0,
    ) &&
    (descriptor.placement === 'local' ||
      descriptor.placement === 'cloud' ||
      descriptor.placement === 'hybrid') &&
    (descriptor.risk === 'low' || descriptor.risk === 'medium' || descriptor.risk === 'high') &&
    typeof descriptor.timeoutMs === 'number' &&
    Number.isInteger(descriptor.timeoutMs) &&
    descriptor.timeoutMs > 0 &&
    typeof descriptor.idempotent === 'boolean'
  );
}
