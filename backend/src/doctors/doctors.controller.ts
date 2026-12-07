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
import { DoctorListQueryDto, sendPage } from '../common/list-query.js';
import { RequirePermission } from '../auth/public.decorator.js';
import { CreateDoctorDto } from './dto/create-doctor.dto.js';
import { UpdateDoctorDto } from './dto/update-doctor.dto.js';
import { DoctorsService } from './doctors.service.js';

@Controller('doctors')
export class DoctorsController {
  constructor(private readonly doctorsService: DoctorsService) {}

  @Get()
  @RequirePermission('doctor:read')
  async findAll(
    @CurrentActor() actor: Actor,
    @Query() query: DoctorListQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return sendPage(response, await this.doctorsService.findAll(actor, query));
  }

  @Get(':id')
  @RequirePermission('doctor:read')
  findById(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.doctorsService.findById(actor, id);
  }

  @Post()
  @RequirePermission('doctor:write')
  create(@CurrentActor() actor: Actor, @Body() createDoctorDto: CreateDoctorDto) {
    return this.doctorsService.create(actor, createDoctorDto);
  }

  @Patch(':id')
  @RequirePermission('doctor:write')
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseIntPipe) id: number,
    @Body() updateDoctorDto: UpdateDoctorDto,
  ) {
    return this.doctorsService.update(actor, id, updateDoctorDto);
  }

  @Delete(':id')
  @RequirePermission('doctor:delete')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.doctorsService.remove(actor, id);
  }
}
