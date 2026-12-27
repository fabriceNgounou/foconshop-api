import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { TrackOrderDto } from '../../orders/dto/update-order-status.dto';

export class OrderReviewDto extends TrackOrderDto {
  @IsInt()
  productId: number;

  @IsInt()
  @Min(1)
  @Max(5)
  value: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
