import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { EnvConfig } from '../config/env.js';
import type { StorageState } from './browser-driver.js';

interface EncryptedStateEnvelope {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

const KEY_SALT = 'opendeliver-storage-state-v1';

/**
 * Persists and reloads per-run Playwright storageState encrypted at rest using
 * AES-256-GCM with a key derived from SESSION_SECRET.
 */
export class EncryptedStorageStateStore {
  private readonly baseDir: string;
  private readonly encryptionKey: Buffer;

  constructor(env: Pick<EnvConfig, 'STORAGE_STATE_DIR' | 'SESSION_SECRET'>) {
    this.baseDir = path.resolve(env.STORAGE_STATE_DIR);
    this.encryptionKey = crypto.scryptSync(env.SESSION_SECRET, KEY_SALT, 32);
  }

  private getFilePath(runId: string): string {
    const safeId = runId.replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.baseDir, `${safeId}.state.enc`);
  }

  async save(runId: string, state: StorageState): Promise<string> {
    await fs.mkdir(this.baseDir, { recursive: true });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const plaintext = Buffer.from(JSON.stringify(state), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    const envelope: EncryptedStateEnvelope = {
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64')
    };

    const filePath = this.getFilePath(runId);
    await fs.writeFile(filePath, JSON.stringify(envelope), { mode: 0o600 });
    return `file:${path.basename(filePath)}`;
  }

  async load(runId: string): Promise<StorageState | null> {
    const filePath = this.getFilePath(runId);
    let raw: string;
    try {
      raw = await fs.readFile(filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw err;
    }

    const envelope = JSON.parse(raw) as EncryptedStateEnvelope;
    const iv = Buffer.from(envelope.iv, 'base64');
    const tag = Buffer.from(envelope.tag, 'base64');
    const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.encryptionKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as StorageState;
  }

  async delete(runId: string): Promise<void> {
    const filePath = this.getFilePath(runId);
    await fs.unlink(filePath).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== 'ENOENT') {
        throw err;
      }
    });
  }
}
