// src/product-variant/dto/update-product-variant.dto.ts
import { IsInt, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdateProductVariantDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  price?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number;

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
