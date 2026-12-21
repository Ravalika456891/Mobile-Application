import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CheckoutLineItemDto {
  @ApiProperty()
  @IsString()
  variantId: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(99)
  quantity: number;
}

export class CheckoutPreviewDto {
  @ApiProperty({ type: [CheckoutLineItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CheckoutLineItemDto)
  items: CheckoutLineItemDto[];

  @ApiProperty()
  @IsString()
  addressId: string;

  @ApiProperty({ enum: ['express', 'standard', 'saver', 'scheduled'] })
  @IsIn(['express', 'standard', 'saver', 'scheduled'])
  deliveryType: 'express' | 'standard' | 'saver' | 'scheduled';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  couponCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  redeemPoints?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isGift?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  giftWrapEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  giftRecipientName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  giftMessage?: string;
}

export class CreateOrderDto extends CheckoutPreviewDto {
  @ApiProperty({ enum: ['COD', 'UPI', 'CREDIT_CARD', 'DEBIT_CARD', 'NET_BANKING'] })
  @IsIn(['COD', 'UPI', 'CREDIT_CARD', 'DEBIT_CARD', 'NET_BANKING'])
  paymentMethod: string;

  @ApiPropertyOptional({ enum: ['standard', 'minimal'] })
  @IsOptional()
  @IsIn(['standard', 'minimal'])
  packagingPref?: 'standard' | 'minimal';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  deliverySlot?: string;
}

export class ValidateCouponDto {
  @IsString()
  code: string;

  @IsInt()
  @Min(0)
  subtotalPaise: number;
}

export class CancelOrderDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
