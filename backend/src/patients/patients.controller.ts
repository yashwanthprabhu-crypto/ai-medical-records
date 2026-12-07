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
import { PatientListQueryDto, sendPage } from '../common/list-query.js';
import { RequirePermission } from '../auth/public.decorator.js';
import { CreatePatientDto } from './dto/create-patient.dto.js';
import { UpdatePatientDto } from './dto/update-patient.dto.js';
import { PatientsService } from './patients.service.js';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Get()
  @RequirePermission('patient:read')
  async findAll(
    @CurrentActor() actor: Actor,
    @Query() query: PatientListQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return sendPage(response, await this.patientsService.findAll(actor, query));
  }

  @Get(':id')
  @RequirePermission('patient:read')
  findById(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.patientsService.findById(actor, id);
  }

  @Post()
  @RequirePermission('patient:write')
  create(@CurrentActor() actor: Actor, @Body() createPatientDto: CreatePatientDto) {
    return this.patientsService.create(actor, createPatientDto);
  }

  @Patch(':id')
  @RequirePermission('patient:write')
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseIntPipe) id: number,
    @Body() updatePatientDto: UpdatePatientDto,
  ) {
    return this.patientsService.update(actor, id, updatePatientDto);
  }

  @Delete(':id')
  @RequirePermission('patient:delete')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.patientsService.remove(actor, id);
  }
}
