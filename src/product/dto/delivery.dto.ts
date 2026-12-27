import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DISTRICT_NAMES, PLACE_NAMES } from '../../common/gabon';
import { DeliveryPlan } from '../../common/delivery';

const MAX_FEE = 5_000_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const BAD_FEE = { message: 'Frais de livraison invalides' };
const BAD_DAYS = { message: 'Nombre de jours invalide (0 à 60)' };

class DeliveryPlaceDto {
  @IsIn(PLACE_NAMES, { message: 'Lieu de livraison inconnu' })
  place: string;

  @IsInt(BAD_FEE)
  @Min(0, BAD_FEE)
  @Max(MAX_FEE, BAD_FEE)
  fee: number;

  @IsInt(BAD_DAYS)
  @Min(0, BAD_DAYS)
  @Max(60, BAD_DAYS)
  days: number;
}

const Fee = (): PropertyDecorator => (target, key) => {
  ValidateIf((_, value) => value !== null)(target, key);
  IsInt(BAD_FEE)(target, key);
  Min(0, BAD_FEE)(target, key);
  Max(MAX_FEE, BAD_FEE)(target, key);
};

/** La livraison d'un article, décidée par son vendeur. */
export class DeliveryDto implements DeliveryPlan {
  @IsIn(DISTRICT_NAMES, { message: 'Choisissez le quartier de la boutique' })
  from: string;

  @Fee()
  near: number | null;

  @Fee()
  mid: number | null;

  @Fee()
  far: number | null;

  @IsInt(BAD_DAYS)
  @Min(0, BAD_DAYS)
  @Max(60, BAD_DAYS)
  days: number;

  @IsString()
  @Matches(TIME, { message: 'Heure de livraison invalide' })
  start: string;

  @IsString()
  @Matches(TIME, { message: 'Heure de livraison invalide' })
  end: string;

  @IsBoolean()
  sunday: boolean;

  @IsOptional()
  @IsInt(BAD_FEE)
  @Min(1, BAD_FEE)
  @Max(MAX_FEE, BAD_FEE)
  freeFrom?: number | null;

  @IsArray()
  @ArrayMaxSize(PLACE_NAMES.length)
  @ArrayUnique((p: DeliveryPlaceDto) => p?.place, {
    message: 'Un lieu de livraison est indiqué deux fois',
  })
  @ValidateNested({ each: true })
  @Type(() => DeliveryPlaceDto)
  places: DeliveryPlaceDto[];
}
