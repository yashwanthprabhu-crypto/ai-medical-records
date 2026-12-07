import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { DEPARTMENT_NAME_MAX } from '../department.entity.js';

export class DepartmentDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Length(1, DEPARTMENT_NAME_MAX)
  name: string;
}
