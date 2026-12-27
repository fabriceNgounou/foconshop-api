import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

class ClaimedOrderDto {
  @IsInt()
  id: number;

  @IsString()
  @MaxLength(64)
  key: string;
}

export class ClaimOrdersDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ClaimedOrderDto)
  orders: ClaimedOrderDto[];
}
