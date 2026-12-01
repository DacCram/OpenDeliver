import type { ServerResponse } from 'node:http';
import type { OrderRunSnapshot, RunLogEvent } from '@opendeliver/shared';
import type { OpenDeliverRepository } from '../db/repositories.js';

interface Subscriber {
  res: ServerResponse;
  pingTimer: NodeJS.Timeout;
}

const KEEPALIVE_INTERVAL_MS = 15_000;

/**
 * Manages Server-Sent Events (SSE) subscriptions for run logs and state snapshots.
 */
export class EventBroker {
  private readonly subscribers = new Map<string, Set<Subscriber>>();

  constructor(private readonly repo: OpenDeliverRepository) {}

  /**
   * Subscribe an HTTP response stream to SSE events for a given runId.
   */
  subscribe(runId: string, res: ServerResponse): void {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const pingTimer = setInterval(() => {
      if (res.writableEnded || res.destroyed) {
        return;
      }
      this.writeEvent(res, 'ping', { timestamp: new Date().toISOString() });
    }, KEEPALIVE_INTERVAL_MS);
    pingTimer.unref();

    const subscriber: Subscriber = { res, pingTimer };
    let runSubscribers = this.subscribers.get(runId);
    if (!runSubscribers) {
      runSubscribers = new Set<Subscriber>();
      this.subscribers.set(runId, runSubscribers);
    }
    runSubscribers.add(subscriber);

    const cleanup = () => {
      clearInterval(pingTimer);
      const set = this.subscribers.get(runId);
      if (set) {
        set.delete(subscriber);
        if (set.size === 0) {
          this.subscribers.delete(runId);
        }
      }
    };

    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  /**
   * Persist a run log event and broadcast it to all active SSE subscribers for the run.
   */
  async emitLog(runId: string, logEvent: RunLogEvent): Promise<void> {
    await this.repo.appendRunLog(logEvent);
    this.broadcast(runId, 'log', logEvent);
  }

  /**
   * Broadcast an updated run snapshot to all active SSE subscribers for the run.
   */
  emitState(runId: string, snapshot: OrderRunSnapshot): void {
    this.broadcast(runId, 'state', snapshot);
  }

  /**
   * Close all active SSE streams (used during graceful server shutdown).
   */
  closeAll(): void {
    for (const [, set] of this.subscribers) {
      for (const sub of set) {
        clearInterval(sub.pingTimer);
        if (!sub.res.writableEnded) {
          sub.res.end();
        }
      }
    }
    this.subscribers.clear();
  }

  private broadcast(runId: string, eventName: string, data: unknown): void {
    const set = this.subscribers.get(runId);
    if (!set) {
      return;
    }
    for (const sub of set) {
      if (sub.res.writableEnded || sub.res.destroyed) {
        continue;
      }
      this.writeEvent(sub.res, eventName, data);
    }
  }

  private writeEvent(res: ServerResponse, eventName: string, data: unknown): void {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
