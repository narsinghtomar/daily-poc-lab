import { appQueue } from '../queue/appQueue.ts';
import { createDemoServer } from './demoServer.ts';
import { createReplayer } from './replayer.ts';

/** A note the server has at version 2, as seen by a device that last read version 1. */
export const STALE_NOTE = { entity: 'note', entityId: 'shared-note', baseVersion: 1 };

const server = createDemoServer([
  {
    entity: STALE_NOTE.entity,
    entityId: STALE_NOTE.entityId,
    record: { version: 2, value: { title: 'Edited by a colleague' } },
  },
]);

/** The demo server answers at once. A short delay makes the "Sending" status visible. */
const DEMO_LATENCY_MS = 800;

/** The app's only replayer. Two of them on one queue would break the ordering. */
export const appReplayer = createReplayer({
  queue: appQueue,
  send: async (mutation) => {
    await new Promise((resolve) => setTimeout(resolve, DEMO_LATENCY_MS));
    return server.send(mutation);
  },
  onError: (error) => console.warn('Replay stopped, the write stays queued', error),
});
