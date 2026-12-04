import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { AuditService } from '../audit/audit.service.js';
import type { Actor } from './actor.js';
import { roleHasPermission } from './roles.js';

/**
 * Field-level protection for clinical content. Roles without `clinical:read`
 * (receptionists, intake staff) get these fields as `null` in every API response, at any
 * depth (e.g. a visit's patient or a patient's visits). Roles without
 * `clinical:write` cannot set or clear them.
 *
 * Matching is by property name, so a new endpoint that returns one of these
 * fields is covered automatically. To protect another field, add it here.
 *
 *   patient:  allergies, chronicConditions
 *   visit:    diagnosis, notes, followUpPlan
 *   document: summary, extractedText
 */
export const CLINICAL_FIELDS: readonly string[] = [
  'allergies',
  'chronicConditions',
  'diagnosis',
  'notes',
  'followUpPlan',
  'summary',
  'extractedText',
];

const CLINICAL_FIELD_SET = new Set(CLINICAL_FIELDS);

function isTraversable(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  if (value instanceof Date || value instanceof StreamableFile || Buffer.isBuffer(value) || ArrayBuffer.isView(value)) {
    return false;
  }
  // Streams and other I/O objects are never record data.
  return typeof (value as { pipe?: unknown }).pipe !== 'function';
}

/** Returns a copy of `value` with every clinical field set to null. Does not mutate the input. */
export function redactClinicalFields<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (Array.isArray(value)) {
    return value.map((item) => redactClinicalFields(item, seen)) as T;
  }
  if (!isTraversable(value)) {
    return value;
  }
  const cached = seen.get(value);
  if (cached) return cached as T;

  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const [key, field] of Object.entries(value)) {
    copy[key] = CLINICAL_FIELD_SET.has(key) ? null : redactClinicalFields(field, seen);
  }
  return copy as T;
}

/** Names of clinical fields present (with any value, including null) in a request body. */
export function clinicalFieldsIn(body: unknown): string[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return [];
  return Object.keys(body).filter((key) => CLINICAL_FIELD_SET.has(key) && (body as Record<string, unknown>)[key] !== undefined);
}

type InterceptedRequest = {
  actor?: Actor;
  body?: unknown;
  method?: string;
  route?: { path?: string };
};

@Injectable()
export class ClinicalFieldsInterceptor implements NestInterceptor {
  constructor(private readonly auditService: AuditService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();

    const request = context.switchToHttp().getRequest<InterceptedRequest>();
    const actor = request.actor;
    if (!actor) return next.handle(); // public routes carry no record data

    if (!roleHasPermission(actor.role, 'clinical:write')) {
      const attempted = clinicalFieldsIn(request.body);
      if (attempted.length > 0) {
        await this.auditService.recordBestEffort({
          actor,
          action: 'access.denied',
          resourceType: 'route',
          outcome: 'denied',
          metadata: {
            permission: 'clinical:write',
            method: request.method ?? 'unknown',
            route: request.route?.path ?? 'unknown',
            fields: attempted,
          },
        });
        throw new ForbiddenException(`Your role cannot edit clinical fields: ${attempted.join(', ')}`);
      }
    }

    if (roleHasPermission(actor.role, 'clinical:read')) return next.handle();
    return next.handle().pipe(map((body: unknown) => redactClinicalFields(body)));
  }
}
