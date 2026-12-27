import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

export class CreateContactDto {
  @Transform(trim)
  @IsString({ message: 'Indiquez votre prénom' })
  @MaxLength(100)
  name: string;

  @Transform(trim)
  @IsOptional()
  @Matches(/^\+?(?:[\s().-]*\d){8,15}$/, {
    message: 'Numéro de téléphone invalide',
  })
  phone?: string;

  @Transform(trim)
  @IsOptional()
  @IsEmail({}, { message: 'Adresse e-mail invalide' })
  email?: string;

  @Transform(trim)
  @IsString({ message: 'Écrivez votre message' })
  @MaxLength(3000)
  message: string;
}

export class ReplyContactDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(3000)
  reply: string;
}
