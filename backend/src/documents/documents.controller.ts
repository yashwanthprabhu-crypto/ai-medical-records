import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Res,
  UploadedFiles,
  UseInterceptors,
  Query,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { diskStorage } from 'multer';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { CurrentActor, type Actor } from '../auth/actor.js';
import { DocumentListQueryDto, sendPage } from '../common/list-query.js';
import { RequirePermission } from '../auth/public.decorator.js';
import { CreateDocumentDto } from './dto/create-document.dto.js';
import { UpdateDocumentDto } from './dto/update-document.dto.js';
import { DocumentsService, MAX_UPLOAD_BYTES, MAX_UPLOAD_FILES } from './documents.service.js';
import { EXTENSION_ALLOWLIST, MIME_ALLOWLIST } from './file-signature.js';

function quarantineDirectory(): string {
  return join(resolve(process.env.UPLOAD_ROOT || join(process.cwd(), 'uploads')), 'quarantine');
}

function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Get()
  @RequirePermission('document:read')
  async findAll(
    @CurrentActor() actor: Actor,
    @Query() query: DocumentListQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return sendPage(response, await this.documentsService.findAll(actor, query));
  }

  @Get('patient/:patientId')
  @RequirePermission('document:read')
  findByPatientId(@CurrentActor() actor: Actor, @Param('patientId', ParseIntPipe) patientId: number) {
    return this.documentsService.findByPatientId(actor, patientId);
  }

  @Get(':id/file')
  @RequirePermission('document:download')
  async download(
    @CurrentActor() actor: Actor,
    @Param('id', ParseIntPipe) id: number,
    @Res() response: Response,
  ) {
    const file = await this.documentsService.getDownload(actor, id);
    response.setHeader('Content-Type', file.mimeType);
    response.setHeader('Content-Disposition', contentDisposition(file.downloadName));
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cache-Control', 'no-store');
    const stream = createReadStream(file.path);
    stream.on('error', () => response.destroy());
    stream.pipe(response);
  }

  @Get(':id')
  @RequirePermission('document:read')
  findById(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.documentsService.findById(actor, id);
  }

  /**
   * Files are written to the quarantine directory under a random name with no
   * extension. The cheap checks below only reject obvious mismatches early;
   * the service then validates file signatures and runs the malware scanner.
   */
  @Post('intake')
  @RequirePermission('document:upload')
  @UseInterceptors(FilesInterceptor('files', MAX_UPLOAD_FILES, {
    storage: diskStorage({
      destination: (_request, _file, callback) => callback(null, quarantineDirectory()),
      filename: (_request, _file, callback) => callback(null, randomUUID()),
    }),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: MAX_UPLOAD_FILES, fields: 10, parts: MAX_UPLOAD_FILES + 10 },
    fileFilter: (_request, file, callback) => {
      const extension = extname(file.originalname).toLowerCase();
      if (!EXTENSION_ALLOWLIST[extension] || !MIME_ALLOWLIST.has(file.mimetype)) {
        callback(new BadRequestException('Only PDF, JPG, JPEG, and PNG files are accepted'), false);
        return;
      }
      callback(null, true);
    },
  }))
  uploadIntake(@CurrentActor() actor: Actor, @UploadedFiles() files: Express.Multer.File[]) {
    return this.documentsService.ingestUploads(actor, files);
  }

  @Post()
  @RequirePermission('document:write')
  create(@CurrentActor() actor: Actor, @Body() createDocumentDto: CreateDocumentDto) {
    return this.documentsService.create(actor, createDocumentDto);
  }

  @Patch(':id')
  @RequirePermission('document:write')
  update(
    @CurrentActor() actor: Actor,
    @Param('id', ParseIntPipe) id: number,
    @Body() updateDocumentDto: UpdateDocumentDto,
  ) {
    const assignedDocumentDto = updateDocumentDto.status === 'saved'
      ? Object.assign(updateDocumentDto, { assignee: actor.email })
      : updateDocumentDto;
    return this.documentsService.update(actor, id, assignedDocumentDto);
  }

  @Delete(':id')
  @RequirePermission('document:delete')
  remove(@CurrentActor() actor: Actor, @Param('id', ParseIntPipe) id: number) {
    return this.documentsService.remove(actor, id);
  }
}
