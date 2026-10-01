import { IsString, IsBoolean, IsOptional, MinLength } from 'class-validator';

export class UpdateTaskDto {
    @IsString()
    @IsOptional()
    @MinLength(3)
    title?: string;

    @IsBoolean()
    @IsOptional()
    completed?: boolean;
}