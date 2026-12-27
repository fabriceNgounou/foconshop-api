import { BadRequestException } from '@nestjs/common';
import { DeliveryStatus, Prisma } from '@prisma/client';

/** Livraisons qu'un livreur a acceptées et pas encore terminées. */
export const TAKEN = [
  'ACCEPTED',
  'PICKED_UP',
  'ON_THE_WAY',
] as const satisfies DeliveryStatus[];

/** Colis en main, colis à rapporter, argent à remettre, livreur à payer ou décision à prendre. */
export const UNSETTLED = {
  OR: [
    { status: { in: [...TAKEN] } },
    { status: 'CANCELLED', pickedUpAt: { not: null }, returnedAt: null },
    { status: 'DELIVERED', cashReceivedAt: null },
    { status: 'DELIVERED', payPaidAt: null },
    { cancelReason: { not: null }, payApproved: null },
    { payApproved: true, payPaidAt: null },
  ],
} satisfies Prisma.DeliveryWhereInput;

/** Un livreur ne disparaît jamais avec un colis ou de l'argent. */
export async function assertCourierSettled(
  prisma: Prisma.TransactionClient,
  courierId: number,
) {
  const open = await prisma.delivery.count({
    where: { courierId, ...UNSETTLED },
  });
  if (open) {
    throw new BadRequestException(
      `Ce livreur a encore ${open} livraison(s) à régler : colis, argent ou paiement. Suspendez-le en attendant.`,
    );
  }
}
