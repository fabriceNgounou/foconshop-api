// src/orders/dto/create-address.dto.ts
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Seuls le prénom et le téléphone sont obligatoires pour commander. */
export class CreateGuestAddressDto {
  @Transform(trim)
  @IsString()
  @Matches(/\S{2,}/, { message: 'Indiquez votre prénom' })
  @MaxLength(100)
  fullName: string;

  @Transform(trim)
  @IsString()
  @Matches(/^\+?(?:[\s().-]*\d){8,15}$/, {
    message: 'Numéro de téléphone invalide',
  })
  phone: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  addressLine?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  country?: string;

  @IsOptional()
  @IsIn(['F', 'H'])
  sex?: string | null;

  /** Quartier de Libreville ou ville de la liste : fixe les frais et le jour. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  place?: string;
}
