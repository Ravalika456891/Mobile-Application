import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class RequestCancellationDto {
  @ApiProperty()
  @IsString()
  @MaxLength(150)
  reason: string;
}

export class ProcessCancellationDto {
  @ApiProperty({ enum: ['approve', 'reject'] })
  @IsIn(['approve', 'reject'])
  decision: 'approve' | 'reject';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  adminNote?: string;
}

export class ReturnLineItemDto {
  @IsString()
  orderItemId: string;

  @IsInt()
  @Min(1)
  qtyRequested: number;
}

export const PHASE8D_RETURN_REASONS = [
  'Damaged product',
  'Incorrect product',
  'Missing product',
  'Quality issue',
  'Defective product',
  'Other eligible policy reason',
] as const;

export class CreateReturnRequestDto {
  @ApiProperty({ enum: PHASE8D_RETURN_REASONS })
  @IsIn(PHASE8D_RETURN_REASONS)
  reason: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;

  @ApiProperty({ type: [ReturnLineItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReturnLineItemDto)
  items: ReturnLineItemDto[];
}

export class ReviewReturnRequestDto {
  @ApiProperty({ enum: ['approved', 'rejected'] })
  @IsIn(['approved', 'rejected'])
  decision: 'approved' | 'rejected';

  @ApiPropertyOptional({ enum: ['restock', 'discard_or_quarantine'] })
  @IsOptional()
  @IsIn(['restock', 'discard_or_quarantine'])
  inspectionOutcome?: 'restock' | 'discard_or_quarantine';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}
