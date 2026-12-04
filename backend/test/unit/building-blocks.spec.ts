/** Unit tests for small, security-relevant building blocks. All data is synthetic. */
import { BadRequestException, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { sanitizeAuditMetadata } from '../../src/audit/audit.service.js';
import { clinicalFieldsIn } from '../../src/auth/clinical-fields.js';
import { permissionsForRole, roleHasPermission, ROLE_PERMISSIONS } from '../../src/auth/roles.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../src/common/db-errors.js';
import { HttpExceptionFilter } from '../../src/common/http-exception.filter.js';
import { containsTerm, pageOptions, DEFAULT_PAGE_SIZE } from '../../src/common/list-query.js';
import { detectFileType } from '../../src/documents/file-signature.js';
import { fixtures } from '../helpers/test-app.js';

describe('roles', () => {
  it('gives pending and unknown roles nothing', () => {
    expect(permissionsForRole('pending')).toEqual([]);
    expect(permissionsForRole('user')).toEqual([]);
    expect(permissionsForRole('__proto__')).toEqual([]);
    expect(roleHasPermission('constructor', 'patient:read')).toBe(false);
  });

  it('keeps clinical access away from receptionists and deletes away from nurses', () => {
    expect(roleHasPermission('receptionist', 'clinical:read')).toBe(false);
    expect(roleHasPermission('receptionist', 'document:upload')).toBe(true);
    expect(roleHasPermission('nurse', 'clinical:write')).toBe(true);
    expect(roleHasPermission('nurse', 'patient:delete')).toBe(false);
    expect(roleHasPermission('doctor', 'visit:delete')).toBe(true);
    expect(roleHasPermission('doctor', 'audit:read')).toBe(false);
    expect(ROLE_PERMISSIONS.admin).toContain('organization:manage');
  });

  it('limits intake staff to the intake inbox, with read-only patients and no clinical access', () => {
    for (const allowed of ['document:upload', 'document:write', 'document:download', 'patient:read', 'visit:read'] as const) {
      expect(roleHasPermission('intake', allowed)).toBe(true);
    }
    for (const denied of ['patient:write', 'visit:write', 'document:delete', 'clinical:read', 'clinical:write', 'organization:manage'] as const) {
      expect(roleHasPermission('intake', denied)).toBe(false);
    }
  });

  it('lets records staff file and remove documents and read, but not write, clinical fields', () => {
    for (const allowed of ['document:delete', 'patient:write', 'clinical:read', 'document:upload'] as const) {
      expect(roleHasPermission('records', allowed)).toBe(true);
    }
    for (const denied of ['clinical:write', 'visit:write', 'patient:delete', 'audit:read', 'organization:manage'] as const) {
      expect(roleHasPermission('records', denied)).toBe(false);
    }
  });
});

describe('clinicalFieldsIn', () => {
  it('finds clinical keys that are present, including null values', () => {
    expect(clinicalFieldsIn({ phone: '1', diagnosis: null, notes: 'x', summary: undefined })).toEqual(['diagnosis', 'notes']);
    expect(clinicalFieldsIn(undefined)).toEqual([]);
    expect(clinicalFieldsIn([{ diagnosis: 'x' }])).toEqual([]);
  });
});

describe('sanitizeAuditMetadata', () => {
  it('keeps allowlisted keys with safe values and drops everything else', () => {
    expect(sanitizeAuditMetadata({
      count: 3,
      fields: ['diagnosis', 'notes'],
      email: 'someone@example.test',
      notes: 'free text',
      reason: 'Synthetic, with <html> & punctuation!',
      route: '/patients/:id',
    })).toEqual({ count: 3, fields: ['diagnosis', 'notes'], reason: '[redacted]', route: '/patients/:id' });
    expect(sanitizeAuditMetadata({ email: 'x' })).toBeNull();
    expect(sanitizeAuditMetadata(undefined)).toBeNull();
  });
});

describe('db error helpers', () => {
  it('recognises SQLite and PostgreSQL constraint codes', () => {
    expect(isUniqueViolation({ driverError: { code: 'SQLITE_CONSTRAINT_UNIQUE' } })).toBe(true);
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isForeignKeyViolation({ code: 'SQLITE_CONSTRAINT_FOREIGNKEY' })).toBe(true);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
    expect(isForeignKeyViolation(null)).toBe(false);
  });
});

describe('list query helpers', () => {
  it('defaults paging and escapes LIKE wildcards in search terms', () => {
    expect(pageOptions(undefined)).toEqual({ take: DEFAULT_PAGE_SIZE, skip: 0 });
    expect(pageOptions({ limit: 10, offset: 20 })).toEqual({ take: 10, skip: 20 });
    expect(containsTerm({ search: '   ' })).toBeUndefined();
    const operator = containsTerm({ search: '50%_off!' });
    expect(operator?.objectLiteralParameters).toEqual({ listSearchTerm: '%50!%!_off!!%' });
  });
});

describe('detectFileType', () => {
  const head = (buffer: Buffer) => buffer.subarray(0, 64);
  const tail = (buffer: Buffer) => buffer.subarray(Math.max(0, buffer.length - 1024));

  it('identifies well-formed PDF, PNG and JPEG files', () => {
    expect(detectFileType(head(fixtures.pdf), tail(fixtures.pdf))?.mimeType).toBe('application/pdf');
    expect(detectFileType(head(fixtures.png), tail(fixtures.png))?.mimeType).toBe('image/png');
    expect(detectFileType(head(fixtures.jpeg), tail(fixtures.jpeg))?.mimeType).toBe('image/jpeg');
  });

  it('rejects truncated files, unknown formats and look-alikes', () => {
    const truncatedPdf = fixtures.pdf.subarray(0, 20);
    expect(detectFileType(head(truncatedPdf), tail(truncatedPdf))).toBeNull();
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    expect(detectFileType(head(html), tail(html))).toBeNull();
    const fakePng = Buffer.concat([fixtures.png.subarray(0, 8), Buffer.from('not a png at all')]);
    expect(detectFileType(head(fakePng), tail(fakePng))).toBeNull();
  });
});

describe('HttpExceptionFilter', () => {
  function run(exception: unknown) {
    const json = vi.fn();
    const status = vi.fn(() => ({ json }));
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status, headersSent: false }),
        getRequest: () => ({ method: 'GET', path: '/patients', requestId: 'req-1' }),
      }),
    };
    new HttpExceptionFilter().catch(exception, host as never);
    return { status, body: json.mock.calls[0][0] };
  }

  it('keeps HttpException status and joins validation messages', () => {
    const result = run(new BadRequestException(['firstName should not be empty', 'limit must not be greater than 500']));
    expect(result.status).toHaveBeenCalledWith(400);
    expect(result.body).toMatchObject({ statusCode: 400, path: '/patients', message: 'firstName should not be empty; limit must not be greater than 500' });
    expect(run(new HttpException({ message: 'Too many requests' }, HttpStatus.TOO_MANY_REQUESTS)).body.message).toBe('Too many requests');
  });

  it('turns unexpected errors into a generic 500 without leaking their message', () => {
    const errors: string[] = [];
    vi.spyOn(Logger.prototype, 'error').mockImplementation((message: unknown) => { errors.push(String(message)); });
    const result = run(new Error('UNIQUE constraint failed: patient value Synthetic-Secret'));
    expect(result.status).toHaveBeenCalledWith(500);
    expect(JSON.stringify(result.body)).not.toContain('Synthetic-Secret');
    expect(errors.join('\n')).not.toContain('Synthetic-Secret');
    expect(errors.join('\n')).toContain('Unhandled Error');
    vi.restoreAllMocks();
  });
});
