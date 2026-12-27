// dto/update-promotion.dto.ts
import {
  IsInt,
  IsEnum,
  IsNumber,
  IsDateString,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { CouponType } from '@prisma/client';

export class UpdatePromotionDto {
  @IsInt()
  productId: number;

  @IsEnum(CouponType)
  type: CouponType;

  @IsNumber()
  value: number;

  /** Rabais dès ce nombre d'articles ; 1 = promotion ordinaire. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(99)
  minQuantity?: number;

  @IsDateString()
  startAt: string;

  @IsDateString()
  endAt: string;
}
