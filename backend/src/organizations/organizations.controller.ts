import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { CurrentActor, type Actor } from '../auth/actor.js';
import { RequirePermission } from '../auth/public.decorator.js';
import { CreateInvitationDto, UpdateMemberRoleDto } from './dto/organization.dto.js';
import { OrganizationsService } from './organizations.service.js';

/** Organization administration. Admin only (`organization:manage`). */
@Controller('organization')
export class OrganizationsController {
  constructor(private readonly organizationsService: OrganizationsService) {}

  @Post('invitations')
  @RequirePermission('organization:manage')
  createInvitation(@CurrentActor() actor: Actor, @Body() body: CreateInvitationDto) {
    return this.organizationsService.createInvitation(actor, body.email, body.role);
  }

  @Get('members')
  @RequirePermission('organization:manage')
  listMembers(@CurrentActor() actor: Actor) {
    return this.organizationsService.listMembers(actor);
  }

  @Patch('members/:id/role')
  @RequirePermission('organization:manage')
  updateMemberRole(
    @CurrentActor() actor: Actor,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateMemberRoleDto,
  ) {
    return this.organizationsService.updateMemberRole(actor, id, body.role);
  }
}
