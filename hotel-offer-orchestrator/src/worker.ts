import { NativeConnection, Worker } from '@temporalio/worker';
import { createActivities } from './activities';
import { config } from './config';
import { TASK_QUEUE } from './constants';
import { errMsg, logger } from './logger';
import { createRedis } from './redis';
import { retry } from './temporalClient';

async function main(): Promise<void> {
  const redis = createRedis();
  redis.on('error', (e) => logger.error('redis error', { error: errMsg(e) }));

  const connection = await retry(
    'temporal',
    () => NativeConnection.connect({ address: config.temporal.address }),
    (m) => logger.warn(m),
  );

  const worker = await Worker.create({
    connection,
    namespace: config.temporal.namespace,
    taskQueue: TASK_QUEUE,
    workflowsPath: require.resolve('./workflows'),
    activities: createActivities(redis),
  });

  const shutdown = () => {
    logger.info('shutting down worker');
    worker.shutdown();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  logger.info('worker started', { taskQueue: TASK_QUEUE, temporal: config.temporal.address });
  await worker.run();
  await connection.close();
  redis.disconnect();
}

main().catch((e) => {
  logger.error('worker crashed', { error: errMsg(e) });
  process.exit(1);
});
