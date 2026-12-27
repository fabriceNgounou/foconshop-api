import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

/** Tranches de 5 ans ; on ne demande jamais l'âge exact. */
export const AGE_RANGES = [
  '-20',
  '20-24',
  '25-29',
  '30-34',
  '35-39',
  '40-44',
  '45-49',
  '50-54',
  '55-59',
  '60-64',
  '65+',
];

/** Un champ absent ne change rien ; null efface la réponse. */
export class ProfileDto {
  /** Quartier ou ville, de la liste ou écrit par le client. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsString()
  @MaxLength(100)
  place?: string | null;

  @IsOptional()
  @IsIn(['F', 'H'])
  sex?: string | null;

  @IsOptional()
  @IsIn(AGE_RANGES)
  ageRange?: string | null;
}
