import { setTimeout as sleep } from 'node:timers/promises';
import type { Provider, Sample } from './model.js';
import type { Store } from './storage.js';

export async function monitor(
  p: Provider,
  store: Store,
  options: {
    seconds: number;
    count: number;
    signal: AbortSignal;
    onSample: (s: Sample) => void;
    onError: (e: unknown) => void;
  },
) {
  const { seconds, count, signal, onSample, onError } = options;
  const recorder = store.recorder();
  let failures = 0,
    taken = 0;
  try {
    while (!signal.aborted && taken < count) {
      let sample: Sample | undefined;
      try {
        sample = await p.sample();
        failures = 0;
      } catch (err) {
        if (signal.aborted) break;
        if (++failures >= 3) throw err;
        onError(err);
      }
      if (sample && !signal.aborted) {
        recorder.write(sample);
        onSample(sample);
        taken++;
      }
      if (taken < count && !signal.aborted)
        await sleep(seconds * 1000, undefined, { signal }).catch((err) => {
          if (!signal.aborted) throw err;
        });
    }
  } finally {
    recorder.release();
    p.stop();
  }
}
