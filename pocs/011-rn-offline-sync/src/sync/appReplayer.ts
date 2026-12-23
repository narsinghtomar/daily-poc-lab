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

/** The app's only replayer. Two of them on one queue would break the ordering. */
export const appReplayer = createReplayer({
  queue: appQueue,
  send: server.send,
  onError: (error) => console.warn('Replay stopped, the write stays queued', error),
});
