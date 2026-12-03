import { Controller, DefaultValuePipe, Get, ParseIntPipe, Query } from '@nestjs/common';
import { CurrentActor, requireOrganization, type Actor } from '../auth/actor.js';
import { RequirePermission } from '../auth/public.decorator.js';
import { AuditService } from './audit.service.js';

/** Read-only. There is intentionally no route that updates or deletes audit entries. */
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  @Get()
  @RequirePermission('audit:read')
  async list(
    @CurrentActor() actor: Actor,
    @Query('limit', new DefaultValuePipe(100), ParseIntPipe) limit: number,
  ) {
    const organizationId = requireOrganization(actor);
    const boundedLimit = Math.min(Math.max(limit, 1), 500);
    await this.auditService.record({ actor, action: 'audit.list', resourceType: 'audit_log' });
    return this.auditService.listForOrganization(organizationId, boundedLimit);
  }
}
