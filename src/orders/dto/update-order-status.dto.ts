import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

/** Étapes d'une commande payée à la livraison. */
export const ORDER_STEPS = [
  'CONFIRMED',
  'IN_TRANSIT',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
] as const;
export type OrderStep = (typeof ORDER_STEPS)[number];

// Anciens noms encore envoyés par le site : livrée = payée, expédiée = en route.
const ALIASES: Record<string, OrderStep> = {
  PAID: 'DELIVERED',
  SHIPPED: 'IN_TRANSIT',
};

export const toOrderStep = (status: string): OrderStep =>
  ALIASES[status] ?? (status as OrderStep);

export class UpdateOrderStatusDto {
  @IsIn([...ORDER_STEPS, ...Object.keys(ALIASES)], {
    message: 'Statut de commande invalide',
  })
  status: string;
}

export class TrackOrderDto {
  @IsInt()
  orderId: number;

  @IsString()
  @MaxLength(30)
  phone: string;

  /** Reçue par le téléphone qui a commandé : ouvre le code de remise. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  key?: string;
}

/** Ce que l'administrateur complète en appelant le client. */
export class UpdateOrderDetailsDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  deliveryFee?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  addressLine?: string;

  /** Jour et heures convenus avec le client. */
  @IsOptional()
  @IsISO8601()
  deliveryStart?: string;

  @IsOptional()
  @IsISO8601()
  deliveryEnd?: string;

  /** Les frais de livraison ont été reçus avant l'envoi. */
  @IsOptional()
  @IsBoolean()
  deliveryPaid?: boolean;
}
