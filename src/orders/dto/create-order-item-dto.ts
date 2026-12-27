// src/orders/dto/create-order.dto.ts
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreateGuestAddressDto } from './create-address.dto';

export class CreateOrderItemDto {
  @IsInt()
  variantId: number;

  @IsInt()
  @Min(1)
  @Max(99)
  quantity: number;
}

export class QuoteOrderDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Votre panier est vide' })
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items: CreateOrderItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;
}

export class CreateOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  guestName?: string;

  @IsOptional()
  @IsEmail({}, { message: 'Adresse e-mail invalide' })
  guestEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  guestPhone?: string;

  @ValidateNested()
  @Type(() => CreateGuestAddressDto)
  address: CreateGuestAddressDto;

  @IsArray()
  @ArrayMinSize(1, { message: 'Votre panier est vide' })
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items: CreateOrderItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(50)
  couponCode?: string;

  @IsOptional()
  @IsBoolean()
  useLoyaltyPoints?: boolean;
}
