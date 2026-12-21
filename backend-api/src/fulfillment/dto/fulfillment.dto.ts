import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ReserveItemDto {
  @IsString()
  variantId: string;

  @IsInt()
  @Min(1)
  @Max(50)
  quantity: number;
}

export class CreateReservationDto {
  @IsString()
  orderId: string;

  @IsString()
  warehouseId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ReserveItemDto)
  items: ReserveItemDto[];

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(15)
  ttlMinutes?: number;
}

export class PickedItemVerificationDto {
  @ApiProperty()
  @IsString()
  orderItemId: string;

  @ApiProperty()
  @IsString()
  batchId: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  qtyPicked: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  substituteVariantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  customerSubstitutionAuthorized?: boolean;
}

export class VerifyPickingPackingDto {
  @ApiProperty()
  @IsString()
  staffWarehouseId: string;

  @ApiProperty({ type: [PickedItemVerificationDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PickedItemVerificationDto)
  items: PickedItemVerificationDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  giftWrapVerified?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  packingNote?: string;
}
