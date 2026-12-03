import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { basename, extname } from 'node:path';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service.js';
import { requireOrganization, type Actor } from '../auth/actor.js';
import { containsTerm, pageOptions, type DocumentListQueryDto, type Page } from '../common/list-query.js';
import { Patient } from '../patients/patient.entity.js';
import { Visit } from '../visits/visit.entity.js';
import { CreateDocumentDto } from './dto/create-document.dto.js';
import { UpdateDocumentDto } from './dto/update-document.dto.js';
import { Document } from './document.entity.js';
import { FileDeletion } from './file-deletion.entity.js';
import { detectFileTypeAtPath, EXTENSION_ALLOWLIST, MIME_ALLOWLIST, type DetectedFileType } from './file-signature.js';
import { FileStorageService, UnsafeStoragePathError } from './file-storage.service.js';
import { MalwareScannerService, ScannerUnavailableError, type ScanStatus } from './malware-scanner.service.js';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_UPLOAD_FILES = 10;

type InspectedUpload = {
  file: Express.Multer.File;
  detected: DetectedFileType;
  title: string;
  scanStatus?: ScanStatus;
  storedFileName?: string;
};

/** Strips path components and control characters from a client filename for use as a title. */
function titleFromFilename(originalName: string): string {
  const name = basename(originalName.replace(/\\/g, '/'));
  const withoutExtension = name.slice(0, name.length - extname(name).length) || name;
  // eslint-disable-next-line no-control-regex
  const cleaned = withoutExtension.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return cleaned || 'Untitled document';
}

function safeDownloadName(title: string, extension: string): string {
  const base = title.replace(/[^\w.\- ]+/g, '_').replace(/^[.\s]+/, '').slice(0, 150) || 'document';
  return `${base}${extension}`;
}

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    @InjectRepository(Document)
    private readonly documentRepository: Repository<Document>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly fileStorage: FileStorageService,
    private readonly scanner: MalwareScannerService,
  ) {}

  /** Search matches title, type, clinician and patient name (never summaries or extracted text). */
  async findAll(actor: Actor, query?: DocumentListQueryDto): Promise<Page<Document>> {
    const organizationId = requireOrganization(actor);
    const base = query?.status ? { organizationId, status: query.status } : { organizationId };
    const term = containsTerm(query);
    const where = term
      ? [
          { ...base, title: term },
          { ...base, type: term },
          { ...base, doctorName: term },
          { ...base, patient: { firstName: term } },
          { ...base, patient: { lastName: term } },
        ]
      : base;
    const [documents, total] = await this.documentRepository.findAndCount({
      where,
      relations: { patient: true, visit: true },
      order: query?.sort === 'name' ? { title: 'ASC', id: 'ASC' } : { id: query?.sort === 'oldest' ? 'ASC' : 'DESC' },
      ...pageOptions(query),
    });
    await this.auditService.record({
      actor,
      action: 'document.list',
      resourceType: 'document',
      metadata: { count: documents.length },
    });
    return { items: documents, total };
  }

  async findByPatientId(actor: Actor, patientId: number): Promise<Document[]> {
    const organizationId = requireOrganization(actor);
    const documents = await this.documentRepository.find({
      where: { patientId, organizationId },
      relations: { patient: true, visit: true },
      order: { documentDate: 'DESC' },
    });
    await this.auditService.record({
      actor,
      action: 'document.list',
      resourceType: 'document',
      metadata: { patientId, count: documents.length },
    });
    return documents;
  }

  async findById(actor: Actor, id: number): Promise<Document> {
    const organizationId = requireOrganization(actor);
    const document = await this.documentRepository.findOne({
      where: { id, organizationId },
      relations: { patient: true, visit: true },
    });

    if (!document) {
      throw new NotFoundException(`Document with id ${id} not found`);
    }

    await this.auditService.record({ actor, action: 'document.view', resourceType: 'document', resourceId: id });
    return document;
  }

  async create(actor: Actor, createDocumentDto: CreateDocumentDto): Promise<Document> {
    const organizationId = requireOrganization(actor);
    return this.dataSource.transaction(async (manager) => {
      const patient = await this.findPatient(manager, organizationId, createDocumentDto.patientId);
      const visit = createDocumentDto.visitId
        ? await this.findVisitForPatient(manager, organizationId, createDocumentDto.visitId, patient.id)
        : undefined;

      const repository = manager.getRepository(Document);
      const document = await repository.save(
        repository.create({ ...createDocumentDto, organizationId, patient, visit }),
      );
      await this.auditService.record(
        {
          actor,
          action: 'document.create',
          resourceType: 'document',
          resourceId: document.id,
          metadata: { patientId: patient.id },
        },
        manager,
      );
      return document;
    });
  }

  /**
   * Accepts a batch of quarantined uploads. Every file must pass signature
   * validation and malware scanning before any of them is stored; otherwise
   * the whole batch is rejected and all quarantined files are deleted.
   */
  async ingestUploads(actor: Actor, files: Express.Multer.File[]): Promise<Document[]> {
    const organizationId = requireOrganization(actor);
    const inspected: InspectedUpload[] = [];
    const promoted: string[] = [];

    try {
      if (!files?.length) {
        throw new BadRequestException('Select at least one PDF or image to upload');
      }
      if (!this.scanner.uploadsAllowed()) {
        throw new ServiceUnavailableException('Uploads are disabled until malware scanning is configured');
      }

      for (const file of files) {
        inspected.push(await this.inspectUpload(file));
      }

      for (const upload of inspected) {
        try {
          upload.scanStatus = await this.scanner.scanFile(upload.file.path);
        } catch (error) {
          if (error instanceof ScannerUnavailableError) {
            this.logger.error(`Upload rejected because malware scanning failed (${error.message})`);
            throw new ServiceUnavailableException('Malware scanning is unavailable, so the files were not accepted');
          }
          throw error;
        }
        if (upload.scanStatus === 'infected') {
          throw new BadRequestException('One or more files were rejected by the malware scanner');
        }
      }

      for (const upload of inspected) {
        upload.storedFileName = await this.fileStorage.promote(upload.file.path, upload.detected.extension);
        promoted.push(upload.storedFileName);
      }

      return await this.dataSource.transaction(async (manager) => {
        const repository = manager.getRepository(Document);
        const saved: Document[] = [];
        for (const upload of inspected) {
          saved.push(
            await repository.save(
              repository.create({
                organizationId,
                title: upload.title,
                type: upload.detected.label,
                fileUrl: upload.storedFileName,
                mimeType: upload.detected.mimeType,
                fileSizeBytes: upload.file.size,
                scanStatus: upload.scanStatus,
                status: 'patient_match',
              }),
            ),
          );
        }
        await this.auditService.record(
          {
            actor,
            action: 'document.upload',
            resourceType: 'document',
            resourceId: saved.length === 1 ? saved[0].id : null,
            metadata: {
              fileCount: saved.length,
              documentIds: saved.map((document) => document.id),
              scanStatus: inspected[0]?.scanStatus,
            },
          },
          manager,
        );
        return saved;
      });
    } catch (error) {
      for (const storedFileName of promoted) {
        await this.fileStorage.discardStored(storedFileName);
      }
      throw error;
    } finally {
      for (const file of files ?? []) {
        if (file?.path) await this.fileStorage.discardQuarantine(file.path);
      }
    }
  }

  private async inspectUpload(file: Express.Multer.File): Promise<InspectedUpload> {
    if (!file.size || file.size <= 0) {
      throw new BadRequestException('Empty files are not accepted');
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new BadRequestException('Files must be 15 MB or smaller');
    }
    const extension = extname(file.originalname).toLowerCase();
    const expectedFromExtension = EXTENSION_ALLOWLIST[extension];
    const detected = await detectFileTypeAtPath(file.path, file.size);
    if (
      !expectedFromExtension ||
      !detected ||
      detected.mimeType !== expectedFromExtension ||
      detected.mimeType !== file.mimetype
    ) {
      throw new BadRequestException(
        'Only valid PDF, JPG, JPEG, and PNG files are accepted, and the file contents must match the file type',
      );
    }
    return { file, detected, title: titleFromFilename(file.originalname) };
  }

  /** Verifies ownership, scan status and path safety, then audits the download. */
  async getDownload(actor: Actor, id: number) {
    const organizationId = requireOrganization(actor);
    const document = await this.documentRepository.findOne({ where: { id, organizationId } });
    if (!document) {
      throw new NotFoundException(`Document with id ${id} not found`);
    }
    if (!document.fileUrl) {
      throw new NotFoundException('No uploaded file is attached to this document');
    }
    if (!this.scanner.isDownloadable(document.scanStatus)) {
      throw new ConflictException('This file has not passed malware scanning and cannot be downloaded');
    }

    let path: string;
    try {
      path = await this.fileStorage.resolveStoredFile(document.fileUrl);
    } catch (error) {
      if (error instanceof UnsafeStoragePathError) {
        this.logger.warn(`Refused unsafe download path for document ${document.id}`);
      }
      throw new NotFoundException('The uploaded file is no longer available');
    }

    const mimeType = document.mimeType && MIME_ALLOWLIST.has(document.mimeType)
      ? document.mimeType
      : 'application/octet-stream';
    await this.auditService.record({
      actor,
      action: 'document.download',
      resourceType: 'document',
      resourceId: document.id,
      metadata: { mimeType },
    });
    return {
      path,
      mimeType,
      downloadName: safeDownloadName(document.title, extname(document.fileUrl)),
    };
  }

  async update(actor: Actor, id: number, updateDocumentDto: UpdateDocumentDto): Promise<Document> {
    const organizationId = requireOrganization(actor);
    return this.dataSource.transaction(async (manager) => {
      const document = await this.findScoped(manager, organizationId, id);

      const previousPatientId = document.patientId ?? null;
      if (updateDocumentDto.patientId !== undefined) {
        if (updateDocumentDto.patientId === null) {
          document.patient = null;
          document.patientId = null;
        } else if (updateDocumentDto.patientId !== document.patientId) {
          const patient = await this.findPatient(manager, organizationId, updateDocumentDto.patientId);
          document.patient = patient;
          document.patientId = patient.id;
        }
      }
      // A visit belongs to one patient: re-matching the document drops a stale visit link.
      if ((document.patientId ?? null) !== previousPatientId && updateDocumentDto.visitId === undefined) {
        document.visit = null;
        document.visitId = null;
      }

      if (updateDocumentDto.status === 'saved' && !document.patientId) {
        throw new BadRequestException('Match this document to a patient before saving it');
      }

      if (updateDocumentDto.visitId !== undefined) {
        if (updateDocumentDto.visitId === null) {
          document.visit = null;
          document.visitId = null;
        } else {
          if (!document.patientId) {
            throw new BadRequestException('Match this document to a patient before linking a visit');
          }
          const visit = await this.findVisitForPatient(manager, organizationId, updateDocumentDto.visitId, document.patientId);
          document.visit = visit;
          document.visitId = visit.id;
        }
      }

      const { patientId: _patientId, visitId: _visitId, ...fields } = updateDocumentDto;
      Object.assign(document, fields, { organizationId });
      const saved = await manager.getRepository(Document).save(document);
      await this.auditService.record(
        {
          actor,
          action: 'document.update',
          resourceType: 'document',
          resourceId: id,
          metadata: {
            fields: Object.keys(updateDocumentDto),
            status: updateDocumentDto.status,
            patientId: saved.patientId,
          },
        },
        manager,
      );
      return saved;
    });
  }

  /**
   * Deletes the record and enqueues its file in one transaction, then removes
   * the file. If the database step fails nothing is touched; if the file step
   * fails the outbox entry is retried by FileStorageService's sweeper.
   */
  async remove(actor: Actor, id: number): Promise<Document> {
    const organizationId = requireOrganization(actor);
    const { document, deletion } = await this.dataSource.transaction(async (manager) => {
      const found = await this.findScoped(manager, organizationId, id);
      await manager.getRepository(Document).remove(found);
      let outbox: FileDeletion | null = null;
      if (found.fileUrl) {
        const repository = manager.getRepository(FileDeletion);
        outbox = await repository.save(
          repository.create({ storedFileName: found.fileUrl, organizationId, status: 'pending', attempts: 0 }),
        );
      }
      await this.auditService.record({ actor, action: 'document.delete', resourceType: 'document', resourceId: id }, manager);
      return { document: { ...found, id } as Document, deletion: outbox };
    });

    if (deletion) {
      await this.fileStorage.processDeletion(deletion);
    }
    return document;
  }

  private async findScoped(manager: EntityManager, organizationId: number, id: number): Promise<Document> {
    const document = await manager.getRepository(Document).findOne({ where: { id, organizationId } });
    if (!document) {
      throw new NotFoundException(`Document with id ${id} not found`);
    }
    return document;
  }

  private async findPatient(manager: EntityManager, organizationId: number, id: number): Promise<Patient> {
    const patient = await manager.getRepository(Patient).findOne({ where: { id, organizationId } });
    if (!patient) {
      throw new NotFoundException(`Patient with id ${id} not found`);
    }
    return patient;
  }

  private async findVisitForPatient(
    manager: EntityManager,
    organizationId: number,
    visitId: number,
    patientId: number,
  ): Promise<Visit> {
    const visit = await manager.getRepository(Visit).findOne({ where: { id: visitId, organizationId } });
    if (!visit) {
      throw new NotFoundException(`Visit with id ${visitId} not found`);
    }
    if (visit.patientId !== patientId) {
      throw new BadRequestException('The visit belongs to a different patient');
    }
    return visit;
  }
}
