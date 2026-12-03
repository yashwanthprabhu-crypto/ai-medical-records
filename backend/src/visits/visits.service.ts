import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { requireOrganization, type Actor } from '../auth/actor.js';
import { roleHasPermission } from '../auth/roles.js';
import { containsTerm, pageOptions, type Page, type VisitListQueryDto } from '../common/list-query.js';
import { Doctor } from '../doctors/doctor.entity.js';
import { Patient } from '../patients/patient.entity.js';
import { CreateVisitDto } from './dto/create-visit.dto.js';
import { UpdateVisitDto } from './dto/update-visit.dto.js';
import { Visit } from './visit.entity.js';

@Injectable()
export class VisitsService {
  constructor(
    @InjectRepository(Visit)
    private readonly visitRepository: Repository<Visit>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Search matches reason for visit and patient name/MRN, plus diagnosis for
   * roles that may read clinical fields (so search cannot leak them).
   */
  async findAll(actor: Actor, query?: VisitListQueryDto): Promise<Page<Visit>> {
    const organizationId = requireOrganization(actor);
    const base = query?.date ? { organizationId, visitDate: query.date } : { organizationId };
    const term = containsTerm(query);
    const where = term
      ? [
          { ...base, reasonForVisit: term },
          { ...base, patient: { firstName: term } },
          { ...base, patient: { lastName: term } },
          { ...base, patient: { patientId: term } },
          ...(roleHasPermission(actor.role, 'clinical:read') ? [{ ...base, diagnosis: term }] : []),
        ]
      : base;
    const [visits, total] = await this.visitRepository.findAndCount({
      where,
      relations: { patient: true, doctor: true, documents: true },
      order: query?.sort === 'oldest' ? { visitDate: 'ASC', id: 'ASC' } : { visitDate: 'DESC', id: 'DESC' },
      ...pageOptions(query),
    });
    await this.auditService.record({ actor, action: 'visit.list', resourceType: 'visit', metadata: { count: visits.length } });
    return { items: visits, total };
  }

  async findById(actor: Actor, id: number): Promise<Visit> {
    const organizationId = requireOrganization(actor);
    const visit = await this.visitRepository.findOne({
      where: { id, organizationId },
      relations: { patient: true, doctor: true, documents: true },
    });

    if (!visit) {
      throw new NotFoundException(`Visit with id ${id} not found`);
    }

    await this.auditService.record({ actor, action: 'visit.view', resourceType: 'visit', resourceId: id });
    return visit;
  }

  async findByPatientId(actor: Actor, patientId: number): Promise<Visit[]> {
    const organizationId = requireOrganization(actor);
    const visits = await this.visitRepository.find({
      where: { patientId, organizationId },
      relations: { patient: true, doctor: true, documents: true },
      order: { visitDate: 'DESC' },
    });
    await this.auditService.record({
      actor,
      action: 'visit.list',
      resourceType: 'visit',
      metadata: { patientId, count: visits.length },
    });
    return visits;
  }

  async create(actor: Actor, createVisitDto: CreateVisitDto): Promise<Visit> {
    const organizationId = requireOrganization(actor);
    return this.dataSource.transaction(async (manager) => {
      const patient = await this.findPatient(manager, organizationId, createVisitDto.patientId);
      const doctor = await this.findDoctor(manager, organizationId, createVisitDto.doctorId);
      const repository = manager.getRepository(Visit);
      const visit = await repository.save(
        repository.create({ ...createVisitDto, organizationId, patient, doctor }),
      );
      await this.auditService.record(
        {
          actor,
          action: 'visit.create',
          resourceType: 'visit',
          resourceId: visit.id,
          metadata: { patientId: patient.id, doctorId: doctor.id },
        },
        manager,
      );
      return visit;
    });
  }

  async update(actor: Actor, id: number, updateVisitDto: UpdateVisitDto): Promise<Visit> {
    const organizationId = requireOrganization(actor);
    return this.dataSource.transaction(async (manager) => {
      const visit = await this.findScoped(manager, organizationId, id);

      if (updateVisitDto.patientId && updateVisitDto.patientId !== visit.patientId) {
        const patient = await this.findPatient(manager, organizationId, updateVisitDto.patientId);
        visit.patient = patient;
        visit.patientId = patient.id;
      }

      if (updateVisitDto.doctorId && updateVisitDto.doctorId !== visit.doctorId) {
        const doctor = await this.findDoctor(manager, organizationId, updateVisitDto.doctorId);
        visit.doctor = doctor;
        visit.doctorId = doctor.id;
      }

      Object.assign(visit, updateVisitDto, { organizationId });
      const saved = await manager.getRepository(Visit).save(visit);
      await this.auditService.record(
        {
          actor,
          action: 'visit.update',
          resourceType: 'visit',
          resourceId: id,
          metadata: { fields: Object.keys(updateVisitDto) },
        },
        manager,
      );
      return saved;
    });
  }

  async remove(actor: Actor, id: number): Promise<Visit> {
    const organizationId = requireOrganization(actor);
    return this.dataSource.transaction(async (manager) => {
      const visit = await this.findScoped(manager, organizationId, id);
      await manager.getRepository(Visit).remove(visit);
      await this.auditService.record({ actor, action: 'visit.delete', resourceType: 'visit', resourceId: id }, manager);
      return visit;
    });
  }

  private async findScoped(manager: EntityManager, organizationId: number, id: number): Promise<Visit> {
    const visit = await manager.getRepository(Visit).findOne({ where: { id, organizationId } });
    if (!visit) {
      throw new NotFoundException(`Visit with id ${id} not found`);
    }
    return visit;
  }

  private async findPatient(manager: EntityManager, organizationId: number, id: number): Promise<Patient> {
    const patient = await manager.getRepository(Patient).findOne({ where: { id, organizationId } });
    if (!patient) {
      throw new NotFoundException(`Patient with id ${id} not found`);
    }
    return patient;
  }

  private async findDoctor(manager: EntityManager, organizationId: number, id: number): Promise<Doctor> {
    const doctor = await manager.getRepository(Doctor).findOne({ where: { id, organizationId } });
    if (!doctor) {
      throw new NotFoundException(`Doctor with id ${id} not found`);
    }
    return doctor;
  }
}
