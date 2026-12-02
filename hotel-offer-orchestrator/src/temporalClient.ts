import { Client, Connection } from '@temporalio/client';
import { config } from './config';

let clientPromise: Promise<Client> | undefined;

/** Lazily connects (and reconnects after a failure) so the API can start before Temporal is ready. */
export function getTemporalClient(): Promise<Client> {
  if (!clientPromise) {
    clientPromise = Connection.connect({ address: config.temporal.address, connectTimeout: '5s' })
      .then((connection) => new Client({ connection, namespace: config.temporal.namespace }))
      .catch((err) => {
        clientPromise = undefined; // allow retry on next request
        throw err;
      });
  }
  return clientPromise;
}

export async function retry<T>(label: string, fn: () => Promise<T>, onFail: (msg: string) => void, attempts = 30, delayMs = 2000): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= attempts) throw e;
      onFail(`${label} not ready (attempt ${i}/${attempts}): ${e instanceof Error ? e.message : e}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}
