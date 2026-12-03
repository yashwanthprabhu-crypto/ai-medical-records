import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Patient } from '../patients/patient.entity.js';
import { Visit } from '../visits/visit.entity.js';
import { Document } from './document.entity.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { FileDeletion } from './file-deletion.entity.js';
import { FileStorageService } from './file-storage.service.js';
import { MalwareScannerService } from './malware-scanner.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Document, Patient, Visit, FileDeletion])],
  controllers: [DocumentsController],
  providers: [DocumentsService, FileStorageService, MalwareScannerService],
  exports: [DocumentsService, FileStorageService],
})
export class DocumentsModule {}
