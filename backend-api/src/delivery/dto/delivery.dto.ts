import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

export class UpsertDeliveryPartnerDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsString()
  @MaxLength(80)
  fullName: string;

  @IsString()
  @MaxLength(16)
  contactPhone: string;

  @IsString()
  warehouseId: string;

  @IsIn(['available', 'busy', 'offline'])
  availabilityStatus: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class AssignPartnerDto {
  @ApiProperty()
  @IsString()
  shipmentId: string;

  @ApiProperty()
  @IsString()
  partnerId: string;
}

export class ReserveSlotDto {
  @IsString()
  warehouseId: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  slotDate: string;

  @IsString()
  slotWindow: string; // e.g. "10:00-12:00"

  @IsOptional()
  @IsString()
  orderId?: string;
}

export class VerifyOtpProofDto {
  @IsString()
  assignmentId: string;

  @IsString()
  @Matches(/^\d{4,6}$/)
  otpCode: string;
}

export const FAILED_DELIVERY_REASONS = [
  'Customer unavailable',
  'Incorrect delivery address',
  'Delivery access problem',
  'Transport damage',
  'Delivery partner unavailable',
  'Operational delay',
  'Rejected delivery',
] as const;

export class FailedDeliveryDto {
  @IsIn(FAILED_DELIVERY_REASONS)
  reasonCode: string;

  @IsIn([
    'reschedule',
    'reassign',
    'return_to_warehouse_for_inspection',
    'cancel_and_refund',
  ])
  resolutionAction: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  perishableItemsCount?: number;
}
