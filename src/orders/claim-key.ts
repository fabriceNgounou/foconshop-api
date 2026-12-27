import { createHmac, timingSafeEqual } from 'crypto';

/** Preuve qu'un téléphone a passé cette commande sans compte. */
export const claimKey = (orderId: number) =>
  createHmac('sha256', process.env.JWT_SECRET ?? '')
    .update(`claim|${orderId}`)
    .digest('hex');

export function isClaimKey(orderId: number, key: string) {
  const expected = Buffer.from(claimKey(orderId));
  const received = Buffer.from(key);
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  );
}
