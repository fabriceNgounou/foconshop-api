import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const PHONE = /^\+?(?:[\s().-]*\d){8,15}$/;

export const VEHICLES = ['À pied', 'Vélo', 'Moto', 'Voiture'];
export const ID_TYPES = [
  'Carte nationale d’identité',
  'Passeport',
  'Permis de conduire',
  'Carte de séjour',
];

/** Ce qui peut attendre : le livreur l'envoie tout de suite ou plus tard. */
export class CourierDetailsDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date de naissance invalide' })
  @IsISO8601({ strict: true }, { message: 'Date de naissance invalide' })
  birthDate?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/\S{2,}/, { message: 'Indiquez votre adresse' })
  @MaxLength(200)
  address?: string;

  @IsOptional()
  @IsIn(VEHICLES, { message: 'Choisissez votre moyen de transport' })
  vehicle?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(20)
  plate?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/\S{2,}/, { message: 'Indiquez une personne à prévenir' })
  @MaxLength(100)
  emergencyName?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(PHONE, { message: 'Téléphone de la personne à prévenir invalide' })
  emergencyPhone?: string;

  @IsOptional()
  @IsIn(ID_TYPES, { message: 'Choisissez votre pièce d’identité' })
  idType?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/\S{4,}/, { message: 'Indiquez le numéro de la pièce' })
  @MaxLength(50)
  idNumber?: string;
}

/** Dossier envoyé avec les fichiers : tout arrive en texte. */
export class ApplyCourierDto extends CourierDetailsDto {
  @IsString()
  @MaxLength(64)
  code: string;

  @Transform(trim)
  @Matches(/^\S+(\s+\S+)+$/, { message: 'Indiquez votre prénom et votre nom' })
  @MaxLength(100)
  fullName: string;

  @Transform(trim)
  @Matches(PHONE, { message: 'Numéro de téléphone invalide' })
  phone: string;

  @Equals('oui', { message: 'Acceptez le contrat pour continuer' })
  accepted: string;

  @IsString()
  @MaxLength(64)
  contractVersion: string;

  @Matches(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/, {
    message: 'Signez dans le cadre',
  })
  @MaxLength(300_000)
  signature: string;
}

/** L'administrateur réclame ce qui manque, quand il le décide. */
export class AskDetailsDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Date invalide' })
  @IsISO8601({ strict: true }, { message: 'Date invalide' })
  by?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CourierSettingsDto {
  @Transform(trim)
  @Matches(/\S{2,}/, { message: 'Indiquez le nom de l’entreprise' })
  @MaxLength(100)
  companyName: string;

  @Transform(trim)
  @Matches(/\S{2,}/, { message: 'Indiquez qui signe pour l’entreprise' })
  @MaxLength(100)
  companyRep: string;

  @Transform(trim)
  @Matches(/\S{2,}/, { message: 'Indiquez l’adresse de l’entreprise' })
  @MaxLength(200)
  companyAddress: string;
}

export class CourierStatusDto {
  @IsIn(['APPROVED', 'REJECTED', 'SUSPENDED'])
  status: 'APPROVED' | 'REJECTED' | 'SUSPENDED';

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SettleDto {
  @IsIn(['cash', 'pay', 'return'])
  what: 'cash' | 'pay' | 'return';

  /** Livraisons affichées à l'écran : jamais une autre, arrivée entre-temps. */
  @IsArray()
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  ids: number[];
}

export class ProposeDto {
  /** Vide : à tous les livreurs validés. */
  @IsOptional()
  @IsInt()
  courierId?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1_000_000)
  pay?: number;
}

/** Prix convenu avec le livreur, pour une ou plusieurs commandes. */
export class PriceDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  ids: number[];

  @IsNumber({}, { message: 'Indiquez le prix convenu' })
  @Min(0)
  @Max(1_000_000)
  total: number;
}

/** Montant convenu pour une commande livrée. */
export class AmountDto {
  @IsInt({ message: 'Indiquez le montant convenu, en FCFA' })
  @Min(0)
  @Max(1_000_000)
  amount: number;
}

const toNumber = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() ? Number(value) : value;

/** Position du téléphone. Absente si le livreur n'a pas de GPS : l'administrateur le voit. */
export class PositionDto {
  @ValidateIf(
    (dto: PositionDto) => dto.lat !== undefined || dto.lng !== undefined,
  )
  @Transform(toNumber)
  @IsLatitude({ message: 'Position invalide' })
  lat?: number;

  @ValidateIf(
    (dto: PositionDto) => dto.lat !== undefined || dto.lng !== undefined,
  )
  @Transform(toNumber)
  @IsLongitude({ message: 'Position invalide' })
  lng?: number;

  @IsOptional()
  @Transform(toNumber)
  @IsNumber()
  @Min(0)
  accuracy?: number;
}

export class DeliverDto extends PositionDto {
  @Transform(trim)
  @Matches(/^\d{4}$/, { message: 'Le code a 4 chiffres' })
  code: string;
}

export class ProblemDto {
  @Transform(trim)
  @Matches(/\S{2,}/, { message: 'Expliquez le problème' })
  @MaxLength(500)
  text: string;
}

export class CancelDeliveryDto extends PositionDto {
  @Transform(trim)
  @Matches(/\S{2,}/, { message: 'Écrivez pourquoi le client annule' })
  @MaxLength(500)
  reason: string;
}

export class PayDecisionDto {
  @IsBoolean()
  pay: boolean;

  /** Obligatoire si aucun prix n'était convenu. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1_000_000)
  amount?: number;

  /** Un refus s'explique : le contrat le promet au livreur. */
  @ValidateIf((dto: PayDecisionDto) => !dto.pay || dto.note !== undefined)
  @Transform(trim)
  @Matches(/\S{2,}/, {
    message: 'Écrivez au livreur pourquoi il n’est pas payé',
  })
  @MaxLength(500)
  note?: string;
}
