import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { parseEnv, type EnvConfig } from './config/env.js';
import { createDatabase, type DatabaseHandle } from './db/client.js';
import { OpenDeliverRepository } from './db/repositories.js';
import { createRequireOwnerAuth } from './auth/plugin.js';
import { EventBroker } from './sse/event-broker.js';
import { JobScheduler } from './scheduler/job-scheduler.js';
import { SessionContextService } from './engine/session-context.js';
import { EncryptedStorageStateStore } from './engine/storage-state-store.js';
import { WorkflowOrchestrator } from './engine/workflow-orchestrator.js';
import { createEmailAliasProvider } from './providers/email-alias.js';
import { createInboxClient } from './providers/inbox-client.js';
import { DiagnosticsService } from './services/diagnostics-service.js';
import { VoucherService } from './services/voucher-service.js';
import { createDefaultRegistry } from './plugins/registry.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerModuleRoutes } from './routes/modules.js';
import { registerAdapterRoutes } from './routes/adapters.js';
import { registerRunRoutes } from './routes/runs.js';
import { registerVoucherRoutes } from './routes/vouchers.js';
import { registerResourceRoutes } from './routes/resources.js';
import { registerInboxRoutes } from './routes/inbox.js';
import { registerCodeRoutes } from './routes/codes.js';
import { registerJobRoutes } from './routes/jobs.js';
import { registerDiagnosticsRoutes } from './routes/diagnostics.js';

export interface AppContext {
  app: FastifyInstance;
  env: EnvConfig;
  db: DatabaseHandle;
  repo: OpenDeliverRepository;
  eventBroker: EventBroker;
  scheduler: JobScheduler;
  orchestrator: WorkflowOrchestrator;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Construct and wire the Fastify application, database, scheduler, orchestrator, and routes.
 */
export async function buildApp(options?: { env?: EnvConfig }): Promise<AppContext> {
  const env = options?.env ?? parseEnv();
  const app = Fastify({
    logger: env.NODE_ENV !== 'test',
    trustProxy: env.TRUST_PROXY
  });

  await app.register(helmet, {
    contentSecurityPolicy: false
  });

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  await app.register(cors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : true,
    credentials: true
  });

  await app.register(cookie);
  await app.register(rateLimit, {
    global: false
  });

  const db = createDatabase(env.DATABASE_URL);
  await db.runMigrations();

  const repo = new OpenDeliverRepository(db);
  const eventBroker = new EventBroker(repo);
  const scheduler = new JobScheduler(repo, env.SCHEDULER_POLL_INTERVAL_MS);
  const sessionContextService = new SessionContextService(env);
  const storageStateStore = new EncryptedStorageStateStore(env);
  const voucherService = new VoucherService(repo);
  const registry = createDefaultRegistry(env);

  const savedAdapterConfigs = await repo.listAdapterConfigs();
  for (const cfg of savedAdapterConfigs) {
    const adapter = registry.getOrderWorkflow(cfg.adapterId);
    if (adapter) {
      try {
        adapter.applyRuntimeOverride(cfg);
        registry.syncOrderWorkflowDescriptor(cfg.adapterId);
      } catch {
        // Ignore corrupted override row so startup remains resilient
      }
    }
  }

  const emailAliasProvider = createEmailAliasProvider(env);
  const diagnostics = new DiagnosticsService(env, db, sessionContextService, emailAliasProvider);
  const inboxClient = createInboxClient(env);
  const orchestrator = new WorkflowOrchestrator({
    env,
    repo,
    registry,
    voucherService,
    sessionContext: sessionContextService,
    storageStateStore,
    inboxClient,
    emailAliasProvider,
    eventBroker,
    scheduler
  });

  scheduler.registerHandler('cooldown_release', async (job) => {
    await repo.clearModuleCooldown(job.moduleId);
  });

  scheduler.registerHandler('post_order_cleanup', async (job) => {
    if (job.runId) {
      await orchestrator.executePostOrderCleanup(job.runId, job.moduleId, job.payload);
    }
  });

  const requireOwnerAuth = createRequireOwnerAuth(env);

  registerHealthRoutes(app, { db, repo });
  registerAuthRoutes(app, { env });
  registerSystemRoutes(app, {
    env,
    db,
    repo,
    sessionContextService,
    requireOwnerAuth
  });
  registerModuleRoutes(app, { registry, repo, requireOwnerAuth });
  registerAdapterRoutes(app, { registry, repo, requireOwnerAuth });
  registerRunRoutes(app, { repo, orchestrator, eventBroker, requireOwnerAuth });
  registerVoucherRoutes(app, { voucherService, requireOwnerAuth });
  registerResourceRoutes(app, { repo, requireOwnerAuth });
  registerInboxRoutes(app, { env, inboxClient, requireOwnerAuth });
  registerCodeRoutes(app, { repo, orchestrator, voucherService, requireOwnerAuth });
  registerJobRoutes(app, { repo, scheduler, requireOwnerAuth });
  registerDiagnosticsRoutes(app, { diagnostics, requireOwnerAuth });

  if (env.NODE_ENV === 'production') {
    const frontendDistDir = path.resolve(currentDir, '../../frontend/dist');
    if (fs.existsSync(frontendDistDir)) {
      await app.register(fastifyStatic, {
        root: frontendDistDir,
        wildcard: false
      });

      app.setNotFoundHandler((request, reply) => {
        if (
          request.method === 'GET' &&
          !request.url.startsWith('/api/') &&
          request.url !== '/healthz' &&
          request.url !== '/readyz'
        ) {
          return reply.sendFile('index.html');
        }
        return reply.code(404).send({ error: 'Not Found' });
      });
    }
  }

  return {
    app,
    env,
    db,
    repo,
    eventBroker,
    scheduler,
    orchestrator
  };
}
