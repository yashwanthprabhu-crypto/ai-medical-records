import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import type { Repository } from 'typeorm';
import { Document } from './document.entity.js';
import { FileDeletion } from './file-deletion.entity.js';

/** Storage names are always server-generated: a UUID plus an allowlisted extension. */
export const STORED_FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|png|jpg|jpeg)$/;
const QUARANTINE_FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class UnsafeStoragePathError extends Error {
  constructor(reason: string) {
    super(`Unsafe storage path: ${reason}`);
    this.name = 'UnsafeStoragePathError';
  }
}

function errorCode(error: unknown): string {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : 'unknown';
}

/**
 * Owns the upload directories:
 *   <UPLOAD_ROOT>/quarantine  files land here first and are never served
 *   <UPLOAD_ROOT>/intake      validated, scanned files referenced by documents
 *
 * Paths are only ever built from a validated storage name joined to the
 * resolved directory, then checked with lstat (no symlinks, regular files only)
 * and realpath (must still be directly inside the directory).
 */
@Injectable()
export class FileStorageService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FileStorageService.name);
  private sweeper?: NodeJS.Timeout;
  readonly root = resolve(process.env.UPLOAD_ROOT || join(process.cwd(), 'uploads'));
  readonly intakeDir = join(this.root, 'intake');
  readonly quarantineDir = join(this.root, 'quarantine');

  constructor(
    @InjectRepository(FileDeletion) private readonly deletionRepository: Repository<FileDeletion>,
    @InjectRepository(Document) private readonly documentRepository: Repository<Document>,
  ) {}

  async onModuleInit(): Promise<void> {
    await mkdir(this.intakeDir, { recursive: true });
    await mkdir(this.quarantineDir, { recursive: true });
    const intervalMs = Number(process.env.FILE_CLEANUP_INTERVAL_MS || 5 * 60 * 1000);
    if (intervalMs > 0) {
      this.sweeper = setInterval(() => {
        void this.processPendingDeletions();
        void this.purgeStaleQuarantine();
      }, intervalMs);
      this.sweeper.unref();
    }
    void this.processPendingDeletions();
    void this.purgeStaleQuarantine();
  }

  /** Removes quarantine leftovers from interrupted uploads (older than QUARANTINE_MAX_AGE_MS, default 1h). */
  async purgeStaleQuarantine(now = Date.now()): Promise<number> {
    const maxAgeMs = Number(process.env.QUARANTINE_MAX_AGE_MS || 60 * 60 * 1000);
    let removed = 0;
    try {
      const realDirectory = await realpath(this.quarantineDir);
      for (const name of await readdir(realDirectory)) {
        if (!QUARANTINE_FILE_NAME.test(name)) continue;
        const path = join(realDirectory, name);
        const stats = await lstat(path);
        if (stats.isFile() && !stats.isSymbolicLink() && now - stats.mtimeMs > maxAgeMs) {
          await unlink(path);
          removed += 1;
        }
      }
    } catch (error) {
      this.logger.warn(`Quarantine cleanup failed (${error instanceof Error ? error.name : 'unknown'})`);
    }
    return removed;
  }

  onModuleDestroy(): void {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  /** Resolves a stored intake file safely. Throws ENOENT errors as-is, UnsafeStoragePathError otherwise. */
  async resolveStoredFile(storedFileName: string): Promise<string> {
    if (!STORED_FILE_NAME.test(storedFileName)) {
      throw new UnsafeStoragePathError('invalid storage name');
    }
    const realDirectory = await realpath(this.intakeDir);
    const candidate = join(realDirectory, storedFileName);
    const stats = await lstat(candidate);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new UnsafeStoragePathError('not a regular file');
    }
    const realCandidate = await realpath(candidate);
    if (dirname(realCandidate) !== realDirectory || !realCandidate.startsWith(realDirectory + sep)) {
      throw new UnsafeStoragePathError('outside upload directory');
    }
    return realCandidate;
  }

  /** Moves a validated quarantine file into intake under a fresh server-generated name. */
  async promote(quarantinePath: string, extension: string): Promise<string> {
    const source = await this.resolveQuarantineFile(quarantinePath);
    const storedFileName = `${randomUUID()}${extension}`;
    await rename(source, join(this.intakeDir, storedFileName));
    return storedFileName;
  }

  /** Deletes a quarantined upload (best effort; only inside the quarantine directory). */
  async discardQuarantine(quarantinePath: string): Promise<void> {
    try {
      await unlink(await this.resolveQuarantineFile(quarantinePath));
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        this.logger.warn(`Could not discard quarantined upload (${error instanceof Error ? error.name : 'unknown'})`);
      }
    }
  }

  /** Removes a just-promoted file whose database insert failed. */
  async discardStored(storedFileName: string): Promise<void> {
    try {
      await unlink(await this.resolveStoredFile(storedFileName));
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        this.logger.warn(`Could not remove unreferenced upload (${error instanceof Error ? error.name : 'unknown'})`);
      }
    }
  }

  private async resolveQuarantineFile(path: string): Promise<string> {
    const realDirectory = await realpath(this.quarantineDir);
    const name = path.split(/[\\/]/).pop() ?? '';
    if (!QUARANTINE_FILE_NAME.test(name)) {
      throw new UnsafeStoragePathError('invalid quarantine name');
    }
    const candidate = join(realDirectory, name);
    const stats = await lstat(candidate);
    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new UnsafeStoragePathError('quarantine entry is not a regular file');
    }
    return candidate;
  }

  /** Retries every pending deletion. Safe to call concurrently with uploads. */
  async processPendingDeletions(): Promise<void> {
    let pending: FileDeletion[];
    try {
      pending = await this.deletionRepository.find({ where: { status: 'pending' }, order: { id: 'ASC' }, take: 100 });
    } catch (error) {
      this.logger.warn(`File cleanup could not read the outbox (${error instanceof Error ? error.name : 'unknown'})`);
      return;
    }
    for (const entry of pending) {
      await this.processDeletion(entry);
    }
  }

  async processDeletion(entry: FileDeletion): Promise<void> {
    try {
      const stillReferenced = await this.documentRepository.exists({ where: { fileUrl: entry.storedFileName } });
      if (stillReferenced) {
        await this.block(entry, 'still_referenced');
        return;
      }

      const path = await this.resolveStoredFile(entry.storedFileName);
      await unlink(path);
      await this.deletionRepository.delete({ id: entry.id });
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        await this.deletionRepository.delete({ id: entry.id }).catch(() => undefined);
        return;
      }
      if (error instanceof UnsafeStoragePathError) {
        this.logger.warn(`File deletion ${entry.id} blocked: ${error.message}`);
        await this.block(entry, 'unsafe_path');
        return;
      }
      entry.attempts += 1;
      entry.lastError = errorCode(error);
      await this.deletionRepository.save(entry).catch(() => undefined);
      this.logger.warn(`File deletion ${entry.id} failed (attempt ${entry.attempts}, ${entry.lastError}); will retry`);
    }
  }

  private async block(entry: FileDeletion, reason: string): Promise<void> {
    entry.status = 'blocked';
    entry.lastError = reason;
    await this.deletionRepository.save(entry).catch(() => undefined);
  }
}
