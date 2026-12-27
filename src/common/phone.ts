const digits = (value: string) => value.replace(/\D/g, '').slice(-8);

/** Le même numéro, écrit avec ou sans indicatif, espaces ou zéro. */
export const samePhone = (a: string, b: string) => digits(a) === digits(b);
