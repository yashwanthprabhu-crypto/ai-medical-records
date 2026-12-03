import { IsDateString, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString } from 'class-validator';

export class CreateVisitDto {
  @IsDateString()
  @IsNotEmpty()
  visitDate: string;

  @IsOptional()
  @IsString()
  reasonForVisit?: string;

  @IsOptional()
  @IsString()
  diagnosis?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  followUpPlan?: string;

  @IsInt()
  @IsPositive()
  patientId: number;

  @IsInt()
  @IsPositive()
  doctorId: number;
}
