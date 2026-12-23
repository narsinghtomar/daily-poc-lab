import type { JsonObject, Mutation } from '../queue/mutationQueue.ts';
import type { SendMutation, SendResult } from './replayer.ts';

export interface ServerRecord {
  version: number;
  /** Null once deleted. The version is kept so a late edit is still caught. */
  value: JsonObject | null;
}

export interface DemoServer {
  send: SendMutation;
  get(entity: string, entityId: string): ServerRecord | undefined;
}

const keyOf = (entity: string, entityId: string) => JSON.stringify([entity, entityId]);

/**
 * In-memory stand-in for the API, used by the app and the tests. It keeps the
 * two promises replay relies on:
 *
 * 1. The same mutation id is applied once. A repeat gets the first answer.
 * 2. A write is applied only if its `baseVersion` is the current version.
 */
export function createDemoServer(
  seed: readonly { entity: string; entityId: string; record: ServerRecord }[] = [],
): DemoServer {
  const records = new Map(seed.map((s) => [keyOf(s.entity, s.entityId), s.record]));
  const applied = new Map<string, SendResult>();

  function apply(mutation: Mutation): SendResult {
    const key = keyOf(mutation.entity, mutation.entityId);
    const current = records.get(key) ?? { version: 0, value: null };
    // Deleting something already gone is what the user wanted, not a conflict.
    if (mutation.kind === 'delete' && current.value === null) return { status: 'applied', version: current.version };
    if (current.version !== (mutation.baseVersion ?? 0)) {
      return {
        status: 'refused',
        issue: { reason: 'conflict', serverVersion: current.version, serverValue: current.value },
      };
    }
    if (mutation.kind === 'update' && current.value === null) {
      return { status: 'refused', issue: { reason: 'rejected', message: 'Record does not exist' } };
    }
    const version = current.version + 1;
    const value = mutation.kind === 'delete' ? null : { ...current.value, ...mutation.payload };
    records.set(key, { version, value });
    return { status: 'applied', version };
  }

  return {
    async send(mutation) {
      const previous = applied.get(mutation.id);
      if (previous) return previous;
      const result = apply(mutation);
      if (result.status === 'applied') applied.set(mutation.id, result);
      return result;
    },
    get: (entity, entityId) => records.get(keyOf(entity, entityId)),
  };
}
