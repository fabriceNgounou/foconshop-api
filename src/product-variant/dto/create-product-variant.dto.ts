// src/product-variant/dto/create-product-variant.dto.ts
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateProductVariantDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsNumber()
  @Min(0)
  price: number;

  @IsInt()
  @Min(0)
  stock: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  intraCityDeliveryFee?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  interCityDeliveryFee?: number;

  /** Vide (null) : pas vendu au Gabon. */
  @IsOptional()
  @IsNumber()
  @Min(1, { message: 'Le prix au Gabon doit être supérieur à 0' })
  priceGabon?: number | null;

  /** Vide (null) : frais fixés au téléphone. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  deliveryFeeGabon?: number | null;
}
