import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentActor, type Actor } from '../auth/actor.js';
import { VisitListQueryDto, sendPage } from '../common/list-query.js';
import { RequirePermission } from '../auth/public.decorator.js';
import { CreateVisitDto } from './dto/create-visit.dto.js';
import { UpdateVisitDto } from './dto/update-visit.dto.js';
import { VisitsService } from './visits.service.js';

@Controller('visits')
export class VisitsController {
  constructor(private readonly visitsService: VisitsService) {}

  @Get()
  @RequirePermission('visit:read')
  async findAll(
    @CurrentActor() actor: Actor,
    @Query() query: VisitListQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return sendPage(response, await this.visitsService.findAll(actor, query));
  }

  @Get('patient/:patientId')
  @RequirePermission('visit:read')
  findByPatientId(@CurrentActor() actor: Actor, @Param('patientId', ParseIntPipe) patientId: number) {
    return this.visitsService.findByPatientId(actor, patientId);
  }

  @Get(':id')
  @RequirePermission('visit:read')
  findById(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.visitsService.findById(actor, id);
  }

  @Post()
  @RequirePermission('visit:write')
  create(@CurrentActor() actor: Actor, @Body() createVisitDto: CreateVisitDto) {
    return this.visitsService.create(actor, createVisitDto);
  }

  @Patch(':id')
  @RequirePermission('visit:write')
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseIntPipe) id: number,
    @Body() updateVisitDto: UpdateVisitDto,
  ) {
    return this.visitsService.update(actor, id, updateVisitDto);
  }

  @Delete(':id')
  @RequirePermission('visit:delete')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.visitsService.remove(actor, id);
  }
}
