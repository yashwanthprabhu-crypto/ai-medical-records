import { IsIn, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString } from 'class-validator';

import { DOCUMENT_STATUSES, type DocumentStatus } from '../document-status.js';

/**
 * Client-writable document fields. Storage fields (fileUrl, mimeType,
 * fileSizeBytes, scanStatus, assignee, organizationId) are server-only so a
 * client cannot point a record at another organization's file.
 */
export class CreateDocumentDto {
  @IsString()
  @IsNotEmpty()
  title: string;

  @IsString()
  @IsNotEmpty()
  type: string;

  @IsOptional()
  @IsString()
  doctorName?: string;

  @IsOptional()
  @IsString()
  hospitalName?: string;

  @IsOptional()
  @IsString()
  documentDate?: string;

  @IsOptional()
  @IsString()
  summary?: string;

  @IsOptional()
  @IsString()
  extractedText?: string;

  @IsOptional()
  @IsIn(DOCUMENT_STATUSES)
  status?: DocumentStatus;

  @IsOptional()
  @IsInt()
  @IsPositive()
  visitId?: number;

  @IsInt()
  @IsPositive()
  patientId: number;
}
