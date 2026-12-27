export const CAMEROON = 'Cameroun';
export const GABON = 'Gabon';

/** Pays écrit de la même façon partout ; sans précision, la boutique vend au Cameroun. */
export const normalizeCountry = (country?: string | null) => {
  const name = country?.trim();
  if (!name) return CAMEROON;
  return name.toLowerCase() === GABON.toLowerCase() ? GABON : name;
};

export const isGabon = (country?: string | null) =>
  normalizeCountry(country) === GABON;
