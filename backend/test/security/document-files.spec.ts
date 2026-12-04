import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FileDeletion } from '../../src/documents/file-deletion.entity.js';
import { detectFileType } from '../../src/documents/file-signature.js';
import { FileStorageService } from '../../src/documents/file-storage.service.js';
import { createTestApp, data, fixtures, type TestApp } from '../helpers/test-app.js';
import { sql } from '../../src/database/database-kind.js';

const EICAR_MARKER = 'SYNTHETIC-MALWARE-TEST-MARKER';

/** Minimal clamd INSTREAM server: replies FOUND when the marker is present, OK otherwise. */
function startFakeClamd(): Promise<Server> {
  const server = createServer((socket) => {
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 10) return;
      let offset = 10; // "zINSTREAM\0"
      const content: Buffer[] = [];
      while (offset + 4 <= buffer.length) {
        const size = buffer.readUInt32BE(offset);
        if (size === 0) {
          const body = Buffer.concat(content).toString('latin1');
          socket.end(body.includes(EICAR_MARKER) ? 'stream: Synthetic-Test-Signature FOUND\0' : 'stream: OK\0');
          return;
        }
        if (offset + 4 + size > buffer.length) return;
        content.push(buffer.subarray(offset + 4, offset + 4 + size));
        offset += 4 + size;
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function unusedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

describe('File signatures', () => {
  it('accepts well-formed fixtures and rejects truncated or mislabeled content', () => {
    const tail = (buffer: Buffer) => buffer.subarray(Math.max(0, buffer.length - 1024));
    expect(detectFileType(fixtures.pdf, tail(fixtures.pdf))?.mimeType).toBe('application/pdf');
    expect(detectFileType(fixtures.png, tail(fixtures.png))?.mimeType).toBe('image/png');
    expect(detectFileType(fixtures.jpeg, tail(fixtures.jpeg))?.mimeType).toBe('image/jpeg');
    const truncatedPdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n');
    expect(detectFileType(truncatedPdf, truncatedPdf)).toBeNull();
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    expect(detectFileType(html, html)).toBeNull();
    const truncatedPng = fixtures.png.subarray(0, 30);
    expect(detectFileType(truncatedPng, truncatedPng)).toBeNull();
  });
});

describe('Uploads, downloads and file lifecycle', () => {
  let t: TestApp;
  let admin: { auth: string };
  const intake = () => join(t.uploadRoot, 'intake');
  const quarantine = () => join(t.uploadRoot, 'quarantine');

  const upload = (buffer: Buffer, filename: string, contentType: string) =>
    t.http().post('/documents/intake').set('Authorization', admin.auth)
      .attach('files', buffer, { filename, contentType });

  beforeAll(async () => {
    t = await createTestApp();
    const org = await t.createOrganization('Synthetic Files Clinic');
    admin = await t.createUser('files-admin@example.test', 'admin', org);
  });

  afterAll(async () => {
    await t.close();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    expect(await readdir(quarantine())).toEqual([]);
  });

  describe('upload validation', () => {
    it('stores valid files under server-generated names using the detected type', async () => {
      const response = await upload(fixtures.png, '../../evil name.PNG', 'image/png').expect(201);
      const [document] = data(response);
      expect(document.fileUrl).toMatch(/^[0-9a-f-]{36}\.png$/);
      expect(document.mimeType).toBe('image/png');
      expect(document.scanStatus).toBe('not_scanned');
      expect(document.title).toBe('evil name');
      expect(await readFile(join(intake(), document.fileUrl))).toEqual(fixtures.png);
    });

    it('rejects spoofed MIME types and extensions', async () => {
      const before = await readdir(intake());
      await upload(fixtures.pdf, 'scan.png', 'image/png').expect(400);
      await upload(fixtures.png, 'scan.pdf', 'application/pdf').expect(400);
      await upload(fixtures.pdf, 'scan.pdf', 'image/png').expect(400);
      expect(await readdir(intake())).toEqual(before);
    });

    it('rejects invalid or malformed signatures', async () => {
      await upload(Buffer.from('<html><script>alert(1)</script></html>'), 'report.pdf', 'application/pdf').expect(400);
      await upload(Buffer.from('%PDF-1.4\nno end marker'), 'report.pdf', 'application/pdf').expect(400);
      await upload(Buffer.from('MZ\x90\x00synthetic'), 'report.jpg', 'image/jpeg').expect(400);
      await upload(Buffer.alloc(0), 'empty.pdf', 'application/pdf').expect(400);
    });

    it('rejects disallowed types', async () => {
      await upload(Buffer.from('MZ\x90\x00'), 'tool.exe', 'application/octet-stream').expect(400);
      await upload(Buffer.from('<svg/>'), 'image.svg', 'image/svg+xml').expect(400);
      await upload(Buffer.from('<html></html>'), 'page.html', 'text/html').expect(400);
    });

    it('rejects oversized files', async () => {
      const oversized = Buffer.concat([fixtures.pdf, Buffer.alloc(15 * 1024 * 1024)]);
      const response = await upload(oversized, 'big.pdf', 'application/pdf');
      expect(response.status).toBe(413);
    });

    it('rejects the whole batch if any file is invalid', async () => {
      const before = await readdir(intake());
      await t.http().post('/documents/intake').set('Authorization', admin.auth)
        .attach('files', fixtures.pdf, { filename: 'ok.pdf', contentType: 'application/pdf' })
        .attach('files', Buffer.from('not a png'), { filename: 'bad.png', contentType: 'image/png' })
        .expect(400);
      expect(await readdir(intake())).toEqual(before);
    });
  });

  describe('download headers', () => {
    it('serves files as attachments with safe headers', async () => {
      const [document] = data(await upload(fixtures.pdf, 'Synthetic "quoted" name.pdf', 'application/pdf').expect(201));
      const response = await t.http().get(`/documents/${document.id}/file`).set('Authorization', admin.auth).expect(200);
      expect(response.headers['content-type']).toBe('application/pdf');
      expect(response.headers['content-disposition']).toMatch(/^attachment; filename="[^"]+\.pdf"/);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['content-security-policy']).toContain('sandbox');
      expect(response.headers['cache-control']).toBe('no-store');
    });
  });

  describe('document deletion', () => {
    const deletions = () => t.dataSource.getRepository(FileDeletion).find();

    it('removes the file when the document is deleted', async () => {
      const [document] = data(await upload(fixtures.pdf, 'a.pdf', 'application/pdf').expect(201));
      const path = join(intake(), document.fileUrl);
      expect(existsSync(path)).toBe(true);
      await t.http().delete(`/documents/${document.id}`).set('Authorization', admin.auth).expect(200);
      expect(existsSync(path)).toBe(false);
      expect(await deletions()).toEqual([]);
    });

    it('succeeds when the file is already missing', async () => {
      const [document] = data(await upload(fixtures.pdf, 'b.pdf', 'application/pdf').expect(201));
      await unlink(join(intake(), document.fileUrl));
      await t.http().delete(`/documents/${document.id}`).set('Authorization', admin.auth).expect(200);
      expect(await deletions()).toEqual([]);
    });

    it('keeps the record and the file when the database transaction fails', async () => {
      const [document] = data(await upload(fixtures.pdf, 'c.pdf', 'application/pdf').expect(201));
      await t.dataSource.query(`ALTER TABLE "audit_log" RENAME TO "audit_log_offline"`);
      try {
        await t.http().delete(`/documents/${document.id}`).set('Authorization', admin.auth).expect(503);
      } finally {
        await t.dataSource.query(`ALTER TABLE "audit_log_offline" RENAME TO "audit_log"`);
      }
      expect(existsSync(join(intake(), document.fileUrl))).toBe(true);
      await t.http().get(`/documents/${document.id}`).set('Authorization', admin.auth).expect(200);
      expect(await deletions()).toEqual([]);
    });

    it('retries file removal through the outbox when the filesystem step fails', async () => {
      const [document] = data(await upload(fixtures.pdf, 'd.pdf', 'application/pdf').expect(201));
      const storage = t.get<FileStorageService>(FileStorageService);
      vi.spyOn(storage, 'resolveStoredFile').mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }));

      await t.http().delete(`/documents/${document.id}`).set('Authorization', admin.auth).expect(200);
      const pending = await deletions();
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({ status: 'pending', attempts: 1, lastError: 'EBUSY' });
      expect(existsSync(join(intake(), document.fileUrl))).toBe(true);

      await storage.processPendingDeletions();
      expect(existsSync(join(intake(), document.fileUrl))).toBe(false);
      expect(await deletions()).toEqual([]);
    });

    it('never deletes outside the upload directory', async () => {
      const outside = join(t.uploadRoot, 'outside-secret.txt');
      await writeFile(outside, 'synthetic secret');
      const repository = t.dataSource.getRepository(FileDeletion);
      for (const storedFileName of ['../outside-secret.txt', '..\\outside-secret.txt', outside, 'not-a-uuid.pdf']) {
        await repository.save(repository.create({ storedFileName, organizationId: 1, status: 'pending', attempts: 0 }));
      }
      await t.get<FileStorageService>(FileStorageService).processPendingDeletions();
      expect(existsSync(outside)).toBe(true);
      const rows = await repository.find();
      expect(rows.every((row) => row.status === 'blocked' && row.lastError === 'unsafe_path')).toBe(true);
      await repository.clear();
    });

    it('refuses to follow symlinks or delete directories', async () => {
      const outside = join(t.uploadRoot, 'outside-target.txt');
      await writeFile(outside, 'synthetic target');
      const linkName = '11111111-2222-3333-4444-555555555555.pdf';
      let symlinkCreated = true;
      try {
        await symlink(outside, join(intake(), linkName));
      } catch {
        symlinkCreated = false; // Windows without symlink privilege
      }
      const directoryName = '66666666-7777-8888-9999-000000000000.pdf';
      await mkdir(join(intake(), directoryName));

      const repository = t.dataSource.getRepository(FileDeletion);
      if (symlinkCreated) {
        await repository.save(repository.create({ storedFileName: linkName, organizationId: 1, status: 'pending', attempts: 0 }));
      }
      await repository.save(repository.create({ storedFileName: directoryName, organizationId: 1, status: 'pending', attempts: 0 }));
      await t.get<FileStorageService>(FileStorageService).processPendingDeletions();

      expect(existsSync(outside)).toBe(true);
      expect(existsSync(join(intake(), directoryName))).toBe(true);
      expect((await repository.find()).every((row) => row.status === 'blocked')).toBe(true);
      await repository.clear();
    });

    it('purges stale quarantine leftovers but keeps recent ones', async () => {
      const stale = join(quarantine(), 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
      await writeFile(stale, 'synthetic partial upload');
      const storage = t.get<FileStorageService>(FileStorageService);
      expect(await storage.purgeStaleQuarantine(Date.now())).toBe(0);
      expect(await storage.purgeStaleQuarantine(Date.now() + 2 * 60 * 60 * 1000)).toBe(1);
      expect(existsSync(stale)).toBe(false);
    });

    it('clears patient and stale visit links when a document is unmatched or re-matched', async () => {
      const patient1 = data(await t.http().post('/patients').set('Authorization', admin.auth)
        .send({ firstName: 'Synthetic', lastName: 'One', patientId: 'MRN-F1' }).expect(201)).id;
      const patient2 = data(await t.http().post('/patients').set('Authorization', admin.auth)
        .send({ firstName: 'Synthetic', lastName: 'Two', patientId: 'MRN-F2' }).expect(201)).id;
      const doctor = data(await t.http().post('/doctors').set('Authorization', admin.auth)
        .send({ firstName: 'Synthetic', lastName: 'Doc', doctorCode: 'DR-F1' }).expect(201)).id;
      const visit = data(await t.http().post('/visits').set('Authorization', admin.auth)
        .send({ visitDate: '2026-02-01', patientId: patient1, doctorId: doctor }).expect(201)).id;
      const [document] = data(await upload(fixtures.pdf, 'link.pdf', 'application/pdf').expect(201));

      await t.http().patch(`/documents/${document.id}`).set('Authorization', admin.auth).send({ visitId: visit }).expect(400);
      await t.http().patch(`/documents/${document.id}`).set('Authorization', admin.auth).send({ patientId: patient1, visitId: visit }).expect(200);
      await t.http().patch(`/documents/${document.id}`).set('Authorization', admin.auth).send({ patientId: patient2, visitId: visit }).expect(400);

      const moved = data(await t.http().patch(`/documents/${document.id}`).set('Authorization', admin.auth).send({ patientId: patient2 }).expect(200));
      expect(moved).toMatchObject({ patientId: patient2, visitId: null });

      const cleared = data(await t.http().patch(`/documents/${document.id}`).set('Authorization', admin.auth).send({ patientId: null }).expect(200));
      expect(cleared.patientId).toBeNull();
      const [row] = await t.dataSource.query(sql(`SELECT "patientId", "visitId" FROM "document" WHERE "id" = ?`), [document.id]);
      expect(row).toEqual({ patientId: null, visitId: null });
    });

    it('does not serve a document whose stored name was tampered with in the database', async () => {
      const [document] = data(await upload(fixtures.pdf, 'e.pdf', 'application/pdf').expect(201));
      await writeFile(join(t.uploadRoot, 'tamper-target.txt'), 'synthetic');
      await t.dataSource.query(sql(`UPDATE "document" SET "fileUrl" = '../tamper-target.txt' WHERE "id" = ?`), [document.id]);
      await t.http().get(`/documents/${document.id}/file`).set('Authorization', admin.auth).expect(404);
    });
  });
});

describe('Malware scanning', () => {
  let clamd: Server;

  beforeAll(async () => {
    clamd = await startFakeClamd();
  });

  afterAll(async () => {
    await new Promise((resolve) => clamd.close(resolve));
  });

  it('marks clean files as clean and rejects infected files', async () => {
    const t = await createTestApp({
      MALWARE_SCANNER: 'clamav',
      CLAMAV_HOST: '127.0.0.1',
      CLAMAV_PORT: String((clamd.address() as AddressInfo).port),
    });
    try {
      const admin = await t.createUser('scan@example.test', 'admin', await t.createOrganization('Synthetic Scan Clinic'));
      const clean = await t.http().post('/documents/intake').set('Authorization', admin.auth)
        .attach('files', fixtures.pdf, { filename: 'clean.pdf', contentType: 'application/pdf' }).expect(201);
      expect(data(clean)[0].scanStatus).toBe('clean');

      const infected = Buffer.from(`%PDF-1.4\n${EICAR_MARKER}\n%%EOF\n`);
      await t.http().post('/documents/intake').set('Authorization', admin.auth)
        .attach('files', infected, { filename: 'infected.pdf', contentType: 'application/pdf' }).expect(400);
      expect(await readdir(join(t.uploadRoot, 'intake'))).toHaveLength(1);
      expect(await readdir(join(t.uploadRoot, 'quarantine'))).toEqual([]);
    } finally {
      await t.close();
    }
  });

  it('fails closed when the scanner is unreachable', async () => {
    const t = await createTestApp({ MALWARE_SCANNER: 'clamav', CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String(await unusedPort()) });
    try {
      const admin = await t.createUser('scan2@example.test', 'admin', await t.createOrganization('Synthetic Scan Clinic'));
      await t.http().post('/documents/intake').set('Authorization', admin.auth)
        .attach('files', fixtures.pdf, { filename: 'a.pdf', contentType: 'application/pdf' }).expect(503);
      expect(await readdir(join(t.uploadRoot, 'intake'))).toEqual([]);
      expect(await readdir(join(t.uploadRoot, 'quarantine'))).toEqual([]);
      expect(await t.dataSource.query(`SELECT * FROM "document"`)).toEqual([]);
    } finally {
      await t.close();
    }
  });

  it('refuses uploads in production when no scanner is configured, and blocks unscanned downloads', async () => {
    const t = await createTestApp({ NODE_ENV: 'development' });
    try {
      const admin = await t.createUser('scan3@example.test', 'admin', await t.createOrganization('Synthetic Scan Clinic'));
      const [document] = data(await t.http().post('/documents/intake').set('Authorization', admin.auth)
        .attach('files', fixtures.pdf, { filename: 'a.pdf', contentType: 'application/pdf' }).expect(201));
      expect(document.scanStatus).toBe('not_scanned');

      process.env.NODE_ENV = 'production';
      await t.http().post('/documents/intake').set('Authorization', admin.auth)
        .attach('files', fixtures.pdf, { filename: 'b.pdf', contentType: 'application/pdf' }).expect(503);
      await t.http().get(`/documents/${document.id}/file`).set('Authorization', admin.auth).expect(409);
      expect(await readdir(join(t.uploadRoot, 'quarantine'))).toEqual([]);
    } finally {
      process.env.NODE_ENV = 'test';
      await t.close();
    }
  });
});
