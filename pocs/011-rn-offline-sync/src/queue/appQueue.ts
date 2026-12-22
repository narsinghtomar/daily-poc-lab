import { appStore } from '../storage/mmkvStore.ts';
import { createMutationQueue } from './mutationQueue.ts';

/** The app's only queue. Reads are synchronous, so it is complete before the first render. */
export const appQueue = createMutationQueue(appStore);
