import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateGatewayOrderDto {
  @ApiProperty()
  @IsString()
  orderId: string;
}

export class VerifyPaymentDto {
  @ApiProperty()
  @IsString()
  orderId: string;

  @ApiProperty()
  @IsString()
  razorpayOrderId: string;

  @ApiProperty()
  @IsString()
  razorpayPaymentId: string;

  @ApiProperty()
  @IsString()
  razorpaySignature: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(100)
  expectedAmountPaise?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  paymentMethod?: string;
}

export class CreateRefundDto {
  @ApiProperty()
  @IsInt()
  @Min(100)
  amountPaise: number;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  reason: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class ConfirmCodDto {
  @ApiProperty()
  @IsInt()
  @Min(0)
  collectedPaise: number;
}
