import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { SUPPORT_STATUSES } from '../operations.util';

export class CreateExpenseDto {
  @IsString()
  @MaxLength(60)
  categoryCode: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;

  @IsString()
  @MaxLength(30)
  expenseDate: string;

  @IsInt()
  @Min(1)
  amountPaise: number;

  @IsString()
  @MaxLength(300)
  description: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  paymentStatus?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  referenceNumber?: string;
}

export class CreatePromotionDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  couponCode?: string;

  @IsString()
  @MaxLength(120)
  name: string;

  @IsString()
  @MaxLength(40)
  discountType: string;

  @IsNumber()
  @Min(0)
  discountValue: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxDiscountPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  usageLimit?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  perCustomerLimit?: number;

  @IsOptional()
  @IsBoolean()
  allowStacking?: boolean;

  @IsString()
  @MaxLength(40)
  startsAt: string;

  @IsString()
  @MaxLength(40)
  endsAt: string;
}

export class EvaluatePromotionDto {
  @IsString()
  userId: string;

  @IsInt()
  @Min(0)
  orderSubtotalPaise: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  alreadyAppliedPromotionIds?: string[];
}

export class ValidateReferralDto {
  @IsString()
  referrerUserId: string;

  @IsString()
  referredUserId: string;

  @IsOptional()
  @IsString()
  firstOrderId?: string;
}

export class GovernSubscriptionDto {
  @IsIn(['pause', 'resume', 'cancel', 'skip', 'auto_charge_attempt'])
  action: 'pause' | 'resume' | 'cancel' | 'skip' | 'auto_charge_attempt';

  @IsOptional()
  @IsBoolean()
  explicitPaymentAuthorization?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class UpdateSupportStatusDto {
  @IsIn(SUPPORT_STATUSES)
  status: string;

  @IsOptional()
  @IsString()
  assignedAgentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reply?: string;
}

export class CreateNotificationCampaignDto {
  @IsIn(['transactional', 'promotional'])
  channelType: 'transactional' | 'promotional';

  @IsString()
  @MaxLength(60)
  category: string;

  @IsString()
  @MaxLength(160)
  title: string;

  @IsString()
  @MaxLength(1000)
  bodyTemplate: string;
}

export class UpsertSettingDto {
  @IsObject()
  valueJson: Record<string, unknown>;
}
