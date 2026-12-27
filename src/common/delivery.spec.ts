import { DeliveryPlan, deliveryLabel, offerFor } from './delivery';
import { distanceKm, findPlace, PLACE_NAMES } from './gabon';

const plan: DeliveryPlan = {
  from: 'Glass',
  near: 1000,
  mid: 2000,
  far: null,
  days: 0,
  start: '14:00',
  end: '18:00',
  sunday: false,
  places: [
    { place: 'Port-Gentil', fee: 6000, days: 3 },
    { place: 'Angondjé', fee: 3500, days: 1 },
  ],
};
// Mardi 29 décembre 2026, 10 h à Libreville.
const tuesday = new Date('2026-12-29T09:00:00Z');

describe('Livraison du vendeur', () => {
  it('suit la distance entre la boutique et le quartier', () => {
    expect(offerFor(plan, 'London', tuesday)?.fee).toBe(1000);
    expect(offerFor(plan, 'Nzeng Ayong', tuesday)?.fee).toBe(2000);
    // Loin, sans tarif : on ne promet rien.
    expect(offerFor(plan, 'Okala', tuesday)).toBeNull();
    // Un quartier avec son propre tarif passe avant la distance.
    expect(offerFor(plan, 'Angondjé', tuesday)?.fee).toBe(3500);
  });

  it('annonce le jour et les heures', () => {
    expect(offerFor(plan, 'London', tuesday)).toEqual({
      fee: 1000,
      start: new Date('2026-12-29T13:00:00Z'),
      end: new Date('2026-12-29T17:00:00Z'),
    });
    const trip = offerFor(plan, 'Port-Gentil', tuesday)!;
    expect(deliveryLabel(trip.start, trip.end)).toBe(
      'vendredi 1 janvier, entre 14:00 et 18:00',
    );
    expect(deliveryLabel(trip.start, null)).toBe('vendredi 1 janvier à 14:00');
  });

  it("passe au lendemain s'il est trop tard, et saute le dimanche", () => {
    const day = (now: string, p = plan) =>
      offerFor(p, 'London', new Date(now))?.start.toISOString().slice(0, 10);
    expect(day('2026-12-29T15:00:00Z')).toBe('2026-12-29');
    expect(day('2026-12-29T15:01:00Z')).toBe('2026-12-30');
    // 23 h 30 en temps universel : déjà le lendemain à Libreville.
    expect(day('2026-12-29T23:30:00Z')).toBe('2026-12-30');
    expect(day('2027-01-02T16:00:00Z')).toBe('2027-01-04');
    expect(day('2027-01-02T16:00:00Z', { ...plan, sunday: true })).toBe(
      '2027-01-03',
    );
  });

  it('ne promet rien sans tarif ou sans lieu connu', () => {
    expect(offerFor(null, 'London', tuesday)).toBeNull();
    expect(offerFor(plan, null, tuesday)).toBeNull();
    expect(offerFor(plan, 'Oyem', tuesday)).toBeNull();
    expect(findPlace('Douala')).toBeNull();
  });

  it('reconnaît les lieux malgré les accents et les tirets', () => {
    expect(findPlace(' port gentil ')).toBe('Port-Gentil');
    expect(findPlace('AKEBE PLAINE')).toBe('Akébé Plaine');
    expect(new Set(PLACE_NAMES).size).toBe(PLACE_NAMES.length);
    expect(PLACE_NAMES.map((name) => findPlace(name))).toEqual(PLACE_NAMES);
    expect(distanceKm('Glass', 'Angondjé')).toBeGreaterThan(15);
  });
});
