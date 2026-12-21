import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class ExportAuditDto {
  @IsString()
  @MaxLength(80)
  reportType: string;

  @IsOptional()
  @IsObject()
  filters?: Record<string, unknown>;
}
