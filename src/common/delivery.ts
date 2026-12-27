import { DISTANCE, distanceKm, isDistrict } from './gabon';

/** Livraison d'un article, telle que le vendeur l'a remplie. */
export interface DeliveryPlan {
  /** Quartier d'où part le colis */
  from: string;
  /** Frais selon la distance ; null = à confirmer par téléphone */
  near: number | null;
  mid: number | null;
  far: number | null;
  /** Jours avant la livraison ; 0 = le jour même */
  days: number;
  /** Heures de passage, « 14:00 » */
  start: string;
  end: string;
  sunday: boolean;
  /** Livraison offerte dans Libreville dès ce montant d'achats */
  freeFrom?: number | null;
  /** Autres villes, ou quartiers qui ont leur propre tarif */
  places: { place: string; fee: number; days: number }[];
}

export interface DeliveryOffer {
  fee: number;
  start: Date;
  end: Date;
}

const DAY = 24 * 3600 * 1000;
/** Libreville est à UTC+1 toute l'année. */
const OFFSET = 3600 * 1000;
/** Il faut au moins ce temps avant la fin du créneau pour livrer le jour même. */
const NOTICE = 2 * 3600 * 1000;

const minutes = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return (h * 60 + m) * 60 * 1000;
};

/** Frais et jour pour un lieu, ou null si le vendeur ne les a pas fixés. */
export function offerFor(
  plan: DeliveryPlan | null,
  place: string | null,
  now = new Date(),
): DeliveryOffer | null {
  if (!plan || !place) return null;
  const own = plan.places.find((p) => p.place === place);
  let fee = own?.fee ?? null;
  if (!own && isDistrict(place)) {
    const km = distanceKm(plan.from, place);
    if (km === null) return null;
    fee =
      km <= DISTANCE.near
        ? plan.near
        : km <= DISTANCE.mid
          ? plan.mid
          : plan.far;
  }
  if (fee === null) return null;

  const local = now.getTime() + OFFSET;
  const today = Math.floor(local / DAY) * DAY;
  let date = today + (own?.days ?? plan.days) * DAY;
  if (date === today && local > today + minutes(plan.end) - NOTICE) date += DAY;
  if (!plan.sunday && new Date(date).getUTCDay() === 0) date += DAY;
  return {
    fee,
    start: new Date(date + minutes(plan.start) - OFFSET),
    end: new Date(date + minutes(plan.end) - OFFSET),
  };
}

/** « mardi 29 décembre, entre 14:00 et 18:00 » */
export function deliveryLabel(start: Date, end: Date | null) {
  const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'Africa/Libreville',
      ...options,
    }).format(date);
  const time = (date: Date) =>
    format(date, { hour: '2-digit', minute: '2-digit' });
  const day = format(start, { weekday: 'long', day: 'numeric', month: 'long' });
  return end && end > start
    ? `${day}, entre ${time(start)} et ${time(end)}`
    : `${day} à ${time(start)}`;
}

/** « 2026-12-29 » */
export const dayInLibreville = (date: Date) =>
  new Date(date.getTime() + OFFSET).toISOString().slice(0, 10);

/** Moments que le client peut souhaiter. */
export const WISHED_TIMES: Record<string, string> = {
  matin: 'le matin',
  'apres-midi': 'l’après-midi',
  soir: 'le soir',
};

/** « mardi 29 décembre, le matin », ou null si le client n'a rien souhaité. */
export function wishLabel(order: {
  wishedDay: string | null;
  wishedTime: string | null;
}) {
  const day =
    order.wishedDay &&
    new Intl.DateTimeFormat('fr-FR', {
      timeZone: 'UTC',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date(order.wishedDay));
  const time = order.wishedTime && WISHED_TIMES[order.wishedTime];
  return [day, time].filter(Boolean).join(', ') || null;
}
