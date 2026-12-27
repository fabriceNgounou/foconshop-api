// src/orders/dto/create-order.dto.ts
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { WISHED_TIMES } from '../../common/delivery';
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
  place?: string;
}

/** Ce que le client a vu et accepté avant de commander. */
export class AgreedDeliveryDto {
  @IsNumber()
  fee: number;

  @IsISO8601()
  start: string;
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

  @IsOptional()
  @ValidateNested()
  @Type(() => AgreedDeliveryDto)
  agreedDelivery?: AgreedDeliveryDto;

  /** Prix des articles affiché au client, avant code promo et points. */
  @IsOptional()
  @IsNumber()
  agreedSubtotal?: number;

  /** Le client règle les frais de livraison avant l'envoi du colis. */
  @IsOptional()
  @IsBoolean()
  prepayDelivery?: boolean;

  /** Jour souhaité par le client, « 2026-12-29 » : à confirmer au téléphone. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Jour de livraison invalide' })
  @IsISO8601({ strict: true }, { message: 'Jour de livraison invalide' })
  wishedDay?: string;

  @IsOptional()
  @IsIn(Object.keys(WISHED_TIMES))
  wishedTime?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(500)
  note?: string;
}
