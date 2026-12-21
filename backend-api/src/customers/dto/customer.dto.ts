import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class UpdateProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  fullName?: string;
}

export class UpsertAddressDto {
  @ApiProperty({ enum: ['home', 'office', 'other'] })
  @IsIn(['home', 'office', 'other'])
  labelType: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  contactName: string;

  @ApiProperty()
  @IsString()
  @MaxLength(16)
  phoneNumber: string;

  @ApiProperty()
  @IsString()
  @MaxLength(120)
  houseLine: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  streetLine: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  landmark?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  city: string;

  @ApiProperty()
  @IsString()
  @MaxLength(80)
  state: string;

  @ApiProperty({ example: '560100' })
  @IsString()
  @Matches(/^[1-9][0-9]{5}$/, { message: 'Valid 6-digit Indian PIN code is required.' })
  postalCode: string;

  @IsOptional()
  @IsNumber()
  latitude?: number;

  @IsOptional()
  @IsNumber()
  longitude?: number;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdatePreferencesDto {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  dietaryCollections?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  avoidAllergens?: string[];

  @IsOptional()
  @IsBoolean()
  personalizationEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  promotionalNotifications?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  expiryReminderDays?: number;

  @IsOptional()
  @IsInt()
  @Min(50000)
  @Max(20000000)
  monthlyBudgetPaise?: number;

  @IsOptional()
  @IsIn(['1', '2', '3-4', '5+'])
  householdSize?: string;

  @IsOptional()
  @IsIn(['daily', 'weekly', 'monthly'])
  planHorizon?: string;
}

export class DeleteAccountDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(6)
  @MaxLength(128)
  password?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  firebaseIdToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}
