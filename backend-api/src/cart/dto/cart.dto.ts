import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsInt, IsString, Max, Min, ValidateNested } from 'class-validator';

export class UpsertCartItemDto {
  @ApiProperty()
  @IsString()
  variantId: string;

  @ApiProperty({ minimum: 0, maximum: 99 })
  @IsInt()
  @Min(0)
  @Max(99)
  quantity: number;
}

export class MergeGuestCartDto {
  @ApiProperty({ type: [UpsertCartItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpsertCartItemDto)
  items: UpsertCartItemDto[];
}
