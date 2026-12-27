/** Boutique dont on peut modifier les produits ; l'administrateur les gère toutes. */
export type ShopAccess = number | 'ANY';

export const shopAccess = (user: {
  role: string;
  vendorId: number | null;
}): ShopAccess => (user.role === 'ADMIN' ? 'ANY' : (user.vendorId ?? -1));

export const canManage = (access: ShopAccess, vendorId: number | null) =>
  access === 'ANY' || access === vendorId;

/** Boutique qui porte les produits mis en ligne par l'administrateur. */
export const OFFICIAL_SHOP_SLUG = 'foconshop';
