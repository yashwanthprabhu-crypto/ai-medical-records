import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common';
import { CurrentActor, type Actor } from '../auth/actor.js';
import { RequirePermission } from '../auth/public.decorator.js';
import { DepartmentsService } from './departments.service.js';
import { DepartmentDto } from './dto/department.dto.js';

/** Hospital departments. Every staff role can read them; only admins change them. */
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  @Get()
  @RequirePermission('doctor:read')
  findAll(@CurrentActor() actor: Actor) {
    return this.departmentsService.findAll(actor);
  }

  @Post()
  @RequirePermission('organization:manage')
  create(@CurrentActor() actor: Actor, @Body() body: DepartmentDto) {
    return this.departmentsService.create(actor, body.name);
  }

  @Patch(':id')
  @RequirePermission('organization:manage')
  update(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number, @Body() body: DepartmentDto) {
    return this.departmentsService.update(actor, id, body.name);
  }

  @Delete(':id')
  @RequirePermission('organization:manage')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.departmentsService.remove(actor, id);
  }
}
