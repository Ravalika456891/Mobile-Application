import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ORDER_STATUSES } from '../../commerce/order-lifecycle.util';

export class AdminUpsertProductDto {
  @IsString()
  id: string;

  @IsString()
  categoryId: string;

  @IsString()
  @MaxLength(150)
  name: string;

  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  image?: string;

  @IsOptional()
  @IsBoolean()
  requiresPrescription?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsString()
  sku: string;

  @IsString()
  weightLabel: string;

  @IsInt()
  @Min(100)
  pricePaise: number;

  @IsInt()
  @Min(100)
  mrpPaise: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  initialStock?: number;
}

export class AdminAdjustInventoryDto {
  @IsString()
  warehouseId: string;

  @IsString()
  variantId: string;

  @IsInt()
  deltaQuantity: number;

  @IsString()
  @MaxLength(150)
  reason: string;
}

export class AdminAdjustInventoryByProductDto {
  @IsString()
  productId: string;

  @IsInt()
  deltaQuantity: number;

  @IsString()
  @MaxLength(150)
  reason: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold?: number;
}

export class AdminUpsertCategoryDto {
  @IsString()
  id: string;

  @IsString()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  image?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  displayOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  subcategories?: string[];
}

export class AdminUpdateOrderStatusDto {
  @IsIn(ORDER_STATUSES)
  status: string;
}

export class AdminUpsertCouponDto {
  @IsString()
  @MaxLength(40)
  code: string;

  @IsIn(['fixed', 'percentage'])
  discountType: string;

  @IsInt()
  @Min(1)
  discountValue: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxDiscPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  usageLimit?: number;

  @IsOptional()
  @IsString()
  expiresAt?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  description?: string;
}

export class AdminValidateImageDto {
  @IsString()
  @MaxLength(2048)
  url: string;
}

export class AdminUpdateCustomerStatusDto {
  @IsBoolean()
  isActive: boolean;
}
