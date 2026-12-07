import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { DOCUMENT_STATUSES, type DocumentStatus } from '../documents/document-status.js';
import type { Response } from 'express';
import { Raw, type FindOperator } from 'typeorm';

export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 500;

/** newest/oldest order by creation; name orders alphabetically (by date for visits). */
export const LIST_SORTS = ['newest', 'oldest', 'name'] as const;
export type ListSort = (typeof LIST_SORTS)[number];

/**
 * Query parameters accepted by every list endpoint:
 *   ?search=<text>&limit=<1..500>&offset=<0..>&sort=newest|oldest|name
 * The response body stays a plain array; the total number of matches is sent
 * in the `X-Total-Count` header so clients can page.
 */
export class ListQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @IsIn(LIST_SORTS)
  sort?: ListSort;
}

/** Documents can also be filtered by intake status. */
export class DocumentListQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(DOCUMENT_STATUSES)
  status?: DocumentStatus;
}

/** Doctors can also be filtered by department id, or `none` for doctors without one. */
export class DoctorListQueryDto extends ListQueryDto {
  @IsOptional()
  @Matches(/^(none|[1-9]\d{0,9})$/, { message: 'departmentId must be a department id or "none"' })
  departmentId?: string;
}

/** Patients can also be filtered to those who had a visit with a doctor of one department. */
export class PatientListQueryDto extends ListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'departmentId must be a department id' })
  @Min(1, { message: 'departmentId must be a department id' })
  departmentId?: number;
}

/** Visits can also be filtered to one day (used by the "Today" dashboard). */
export class VisitListQueryDto extends ListQueryDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be YYYY-MM-DD' })
  date?: string;
}

export type Page<T> = { items: T[]; total: number };

export function pageOptions(query: ListQueryDto | undefined): { take: number; skip: number } {
  return { take: query?.limit ?? DEFAULT_PAGE_SIZE, skip: query?.offset ?? 0 };
}

/** `%term%` for a LIKE search, or undefined when there is no search term. */
export function containsTerm(query: ListQueryDto | undefined): FindOperator<string> | undefined {
  const term = query?.search?.trim();
  if (!term) return undefined;
  // Treat the user's text literally: escape LIKE wildcards with "!" (SQLite LIKE is case-insensitive for ASCII).
  const escaped = term.replace(/[!%_]/g, (character) => `!${character}`);
  // LOWER() on both sides: SQLite's LIKE ignores case, PostgreSQL's does not.
  return Raw((column) => `LOWER(${column}) LIKE LOWER(:listSearchTerm) ESCAPE '!'`, { listSearchTerm: `%${escaped}%` });
}

/** Sends the total in a header and returns the items (the body format is unchanged). */
export function sendPage<T>(response: Response, page: Page<T>): T[] {
  response.setHeader('X-Total-Count', String(page.total));
  return page.items;
}
