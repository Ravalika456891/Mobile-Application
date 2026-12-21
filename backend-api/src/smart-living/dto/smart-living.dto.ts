import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpsertKitchenItemDto {
  @IsOptional()
  @IsString()
  productId?: string;

  @IsString()
  @MaxLength(120)
  productName: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsNumber()
  @Min(0)
  availableQuantity: number;

  @IsOptional()
  @IsString()
  unit?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  lowStockThreshold?: number;

  @IsOptional()
  @IsString()
  expiryDate?: string;

  @IsOptional()
  @IsIn(['manufacturer_use_by', 'best_before', 'customer_estimate'])
  expirySource?: string;
}

export class UpsertShoppingListDto {
  @IsString()
  @MaxLength(100)
  title: string;

  @IsOptional()
  @IsString()
  familyId?: string;

  @IsArray()
  itemsJson: any[];
}

export class UpsertMealPlanDto {
  @IsIn(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  dayOfWeek: string;

  @IsIn(['Breakfast', 'Lunch', 'Dinner'])
  mealSlot: string;

  @IsString()
  recipeId: string;

  @IsInt()
  @Min(1)
  @Max(12)
  servings: number;
}

export class CreateAlertDto {
  @IsString()
  variantId: string;

  @IsIn(['price_drop', 'back_in_stock'])
  alertType: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  baselinePricePaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  targetPricePaise?: number;
}

export class CreateFamilyDto {
  @IsString()
  @MaxLength(80)
  name: string;
}

export class AddFamilyMemberDto {
  @IsString()
  @MaxLength(80)
  name: string;

  @IsIn(['owner', 'member'])
  role: string;

  @IsOptional()
  @IsBoolean()
  canEdit?: boolean;
}

export class CreateSubscriptionDto {
  @IsString()
  variantId: string;

  @IsString()
  @MaxLength(120)
  productName: string;

  @IsInt()
  @Min(1)
  @Max(20)
  quantity: number;

  @IsIn(['daily', 'alternate_days', 'weekly', 'biweekly', 'monthly'])
  frequency: string;
}

export class CreateFeedbackDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  orderId?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(50)
  category: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  comment: string;
}

export class CreateSupportRequestDto {
  @IsOptional()
  @IsString()
  orderId?: string;

  @IsIn(['ticket', 'product_request', 'faq_escalation'])
  requestType: string;

  @IsString()
  @MaxLength(500)
  summary: string;
}
