import { buildApp } from './app.js';

try {
  process.loadEnvFile?.();
} catch {
  // .env file is optional; environment variables may be injected by the container runtime.
}

async function main(): Promise<void> {
  const { app, env, db, eventBroker, scheduler, orchestrator } = await buildApp();

  await scheduler.start();
  await app.listen({ host: env.HOST, port: env.PORT });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info(`Received ${signal}, shutting down gracefully...`);
    scheduler.stop();
    eventBroker.closeAll();
    await orchestrator.shutdown();
    await app.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

main().catch((err) => {
  console.error('Failed to start OpenDeliver backend:', err);
  process.exit(1);
});
