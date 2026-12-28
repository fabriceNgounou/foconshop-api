import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Resend } from 'resend';

import { deliveryLabel, wishLabel } from '../common/delivery';

interface OrderEmail {
  id: number;
  subtotal: number | null;
  deliveryFee: number | null;
  deliveryStart: Date | null;
  deliveryEnd: Date | null;
  prepayDelivery: boolean;
  wishedDay: string | null;
  wishedTime: string | null;
  note: string | null;
  deliveryPaidAt: Date | null;
  discountAmount: number;
  loyaltyPointsUsed: number;
  totalAmount: number;
  address: {
    fullName: string;
    phone: string;
    city: string;
    addressLine: string;
  };
  items: {
    name: string;
    variantName: string | null;
    quantity: number;
    unitPrice: number;
  }[];
}

const ORANGE = '#f97316';

/** Tout texte saisi par un client passe par ici avant d'entrer dans un e-mail. */
const esc = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
const money = (amount: number) =>
  `${Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+$)/g, ' ')} FCFA`;

const layout = (title: string, body: string) => `
  <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#333">
    <h2 style="color:${ORANGE};margin-top:0">${title}</h2>
    ${body}
    <p style="margin-top:32px;color:#888;font-size:12px">FoconShop · Paiement à la livraison</p>
  </div>`;
const button = (url: string, label: string) =>
  `<p style="margin-top:24px"><a href="${url}" style="background:${ORANGE};color:#fff;padding:12px 24px;text-decoration:none;border-radius:24px;display:inline-block">${label}</a></p>`;
const code = (value: string) =>
  `<p style="font-size:34px;letter-spacing:8px;font-weight:bold;text-align:center;color:${ORANGE}">${value}</p><p>Ce code expire dans 10 minutes.</p>`;

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private readonly resend: Resend;
  private readonly siteUrl: string;

  constructor(configService: ConfigService) {
    this.resend = new Resend(configService.get<string>('RESEND_API_KEY'));
    this.siteUrl =
      configService.get<string>('SITE_URL') ?? 'https://www.foconshop.com';
  }

  /** Resend signale ses refus dans `error` sans lever d'exception. */
  private async send(
    to: string,
    subject: string,
    html: string,
    extra: {
      from?: string;
      replyTo?: string;
      attachments?: { filename: string; content: Buffer }[];
    } = {},
  ) {
    const { error } = await this.resend.emails.send({
      from: 'FoconShop <noreply@foconshop.com>',
      to,
      subject,
      html,
      ...extra,
    });
    if (error) throw new Error(`E-mail non envoyé : ${error.message}`);
  }

  sendOtpEmail(email: string, otpCode: string) {
    return this.send(
      email,
      'Code de vérification - Inscription',
      layout(
        'Bienvenue !',
        `<p>Votre code de vérification est :</p>${code(otpCode)}<p style="color:#666;font-size:12px">Si vous n'avez pas demandé ce code, ignorez cet e-mail.</p>`,
      ),
    );
  }

  sendPasswordResetOtp(email: string, otpCode: string) {
    return this.send(
      email,
      'Réinitialisation de mot de passe',
      layout(
        'Réinitialisation de mot de passe',
        `<p>Votre code de vérification est :</p>${code(otpCode)}<p>Si vous n'avez rien demandé, ignorez cet e-mail : votre mot de passe reste inchangé.</p>`,
      ),
    );
  }

  async sendPasswordResetConfirmation(email: string) {
    try {
      await this.send(
        email,
        'Mot de passe modifié avec succès',
        layout(
          'Mot de passe modifié',
          "<p>Vous pouvez vous connecter avec votre nouveau mot de passe.</p><p>Si vous n'êtes pas à l'origine de ce changement, contactez-nous tout de suite.</p>",
        ),
      );
    } catch (error) {
      // Le mot de passe est déjà changé : ne pas faire croire à un échec.
      this.logger.error('Confirmation de mot de passe non envoyée', error);
    }
  }

  /** Frais de livraison réglés avant l'envoi du colis. */
  private paidBefore(order: OrderEmail) {
    return order.deliveryPaidAt ? (order.deliveryFee ?? 0) : 0;
  }

  private itemsTable(order: OrderEmail, withTotals: boolean) {
    const row = (label: string, value: string, bold = false) =>
      `<tr><td style="padding:6px 0;${bold ? 'font-weight:bold' : ''}">${label}</td><td style="padding:6px 0;text-align:right;${bold ? 'font-weight:bold' : ''}">${value}</td></tr>`;
    const items = order.items
      .map((i) =>
        row(
          `${i.quantity} × ${esc(i.name)}${i.variantName ? `<br><strong>Modèle : ${esc(i.variantName)}</strong>` : ''}`,
          money(i.unitPrice * i.quantity),
        ),
      )
      .join('');
    const discount = order.discountAmount + order.loyaltyPointsUsed;
    const paid = this.paidBefore(order);
    const totals = withTotals
      ? (discount ? row('Réduction', `- ${money(discount)}`) : '') +
        row(
          'Livraison',
          order.deliveryFee === null
            ? 'à confirmer par téléphone'
            : order.deliveryFee === 0
              ? 'Gratuite'
              : money(order.deliveryFee),
        ) +
        (order.deliveryStart
          ? row(
              'Livraison prévue',
              deliveryLabel(order.deliveryStart, order.deliveryEnd),
            )
          : '') +
        (order.deliveryPaidAt
          ? row('Frais de livraison déjà payés', `- ${money(paid)}`)
          : order.prepayDelivery
            ? row('Frais de livraison', "à payer avant l'envoi")
            : '') +
        row(
          'Total à payer à la livraison',
          money(order.totalAmount - paid),
          true,
        )
      : '';
    return `<table style="width:100%;border-collapse:collapse;border-top:1px solid #eee;margin-top:16px">${items}${totals}</table>`;
  }

  /** Jour souhaité et message, seulement si le client les a donnés. */
  private wishes(order: OrderEmail) {
    const wish = wishLabel(order);
    return (
      (wish
        ? `<p>Livraison souhaitée : <strong>${esc(wish)}</strong>, à confirmer par téléphone.</p>`
        : '') +
      (order.note
        ? `<p>Message : ${esc(order.note).replace(/\n/g, '<br>')}</p>`
        : '')
    );
  }

  sendOrderConfirmation(email: string, order: OrderEmail, invoice: Buffer) {
    return this.send(
      email,
      `Commande #${order.id} reçue`,
      layout(
        `Merci ${esc(order.address.fullName)} !`,
        `<p>Votre commande #${order.id} est enregistrée. Nous vous appelons au <strong>${esc(order.address.phone)}</strong> pour organiser la livraison. Vous payez à la réception.</p>${this.wishes(order)}${this.itemsTable(order, true)}${button(`${this.siteUrl}/suivi?commande=${order.id}`, 'Suivre ma commande')}`,
      ),
      {
        from: 'FoconShop <billing@foconshop.com>',
        attachments: [
          { filename: `Commande-${order.id}.pdf`, content: invoice },
        ],
      },
    );
  }

  /** `isAdmin` : seul l'administrateur voit le total de toute la commande. */
  sendNewOrderAlert(email: string, order: OrderEmail, isAdmin: boolean) {
    const { fullName, phone, city, addressLine } = order.address;
    const place = [addressLine, city].filter(Boolean).join(', ');
    return this.send(
      email,
      `Nouvelle commande #${order.id}`,
      layout(
        `Nouvelle commande #${order.id}`,
        `<p><strong>${esc(fullName)}</strong><br><a href="tel:${esc(phone.replace(/[^\d+]/g, ''))}">${esc(phone)}</a><br>${place ? esc(place) : 'Adresse à demander au client'}</p>${this.wishes(order)}${this.itemsTable(order, isAdmin)}${button(`${this.siteUrl}/${isAdmin ? 'admin' : 'vendeur'}/commandes`, 'Ouvrir la commande')}`,
      ),
    );
  }

  sendOrderStep(email: string, order: OrderEmail, step: string, extra = '') {
    const texts: Record<string, [string, string]> = {
      CONFIRMED: ['confirmée', 'Nous préparons votre commande.'],
      IN_TRANSIT: ['expédiée', 'Votre commande est en route.'],
      OUT_FOR_DELIVERY: [
        'en cours de livraison',
        `Le livreur arrive. Préparez ${money(order.totalAmount - this.paidBefore(order))} et gardez votre téléphone près de vous.`,
      ],
      DELIVERED: [
        'livrée',
        'Merci pour votre confiance ! Êtes-vous content de votre achat ? Donnez des étoiles et votre avis : cela aide les autres clients et nous aide à nous améliorer.',
      ],
      CANCELLED: [
        'annulée',
        order.deliveryPaidAt
          ? 'Votre commande est annulée. Nous vous appelons au sujet des frais de livraison déjà payés.'
          : 'Votre commande est annulée. Vous n’avez rien à payer.',
      ],
    };
    const [label, text] = texts[step];
    return this.send(
      email,
      `Commande #${order.id} ${label}`,
      layout(
        `Commande #${order.id} ${label}`,
        `<p>Bonjour ${esc(order.address.fullName)},</p><p>${text}</p>${extra && `<p><strong>${esc(extra)}</strong></p>`}${this.itemsTable(order, step !== 'CANCELLED')}${button(`${this.siteUrl}/suivi?commande=${order.id}`, step === 'DELIVERED' ? 'Donner mon avis' : 'Suivre ma commande')}`,
      ),
    );
  }

  sendCourierNotice(
    email: string,
    title: string,
    text: string,
    offer?: { lines: string[]; deliveryId: number },
  ) {
    const list = offer
      ? `<ul>${offer.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`
      : '';
    return this.send(
      email,
      title,
      layout(
        esc(title),
        `<p>${esc(text)}</p>${list}${button(`${this.siteUrl}/livreur${offer ? `?livraison=${offer.deliveryId}` : ''}`, offer ? 'Voir la commande' : 'Ouvrir mon espace livreur')}`,
      ),
    );
  }

  sendCartReminderEmail(
    to: string,
    items: { name: string; quantity: number; unitPrice: number }[],
  ) {
    const rows = items
      .map(
        (i) =>
          `<li>${i.quantity} × ${esc(i.name)} : ${money(i.unitPrice * i.quantity)}</li>`,
      )
      .join('');
    return this.send(
      to,
      'Vos articles vous attendent',
      layout(
        'Vous avez oublié des articles',
        `<p>Votre panier contient :</p><ul>${rows}</ul><p>Commandez maintenant et payez à la livraison.</p>${button(`${this.siteUrl}/panier`, 'Reprendre mon panier')}`,
      ),
    );
  }

  sendContactAlert(
    to: string,
    contact: {
      name: string;
      phone: string | null;
      email: string | null;
      message: string;
    },
  ) {
    return this.send(
      to,
      `Message de ${contact.name.replace(/[\r\n]+/g, ' ')}`,
      layout(
        'Nouveau message',
        `<p><strong>${esc(contact.name)}</strong><br>${esc([contact.phone, contact.email].filter(Boolean).join(' · '))}</p><p style="white-space:pre-wrap">${esc(contact.message)}</p>${button(`${this.siteUrl}/admin/messages`, 'Répondre')}`,
      ),
      contact.email ? { replyTo: contact.email } : {},
    );
  }

  sendContactReply(to: string, name: string, question: string, reply: string) {
    return this.send(
      to,
      'Réponse de FoconShop',
      layout(
        `Bonjour ${esc(name)},`,
        `<p style="white-space:pre-wrap">${esc(reply)}</p><p style="border-left:3px solid #ddd;padding-left:12px;color:#777;white-space:pre-wrap">${esc(question)}</p>`,
      ),
    );
  }

  sendShopDecision(to: string, shop: string, approved: boolean) {
    return this.send(
      to,
      approved ? 'Votre boutique est ouverte' : 'Votre boutique est suspendue',
      layout(
        esc(shop),
        approved
          ? `<p>Votre boutique est validée. Vous pouvez mettre vos produits en ligne.</p>${button(`${this.siteUrl}/vendeur/dashboard`, 'Ouvrir ma boutique')}`
          : '<p>Votre boutique n’est pas validée pour le moment. Écrivez-nous pour en savoir plus.</p>',
      ),
    );
  }
}
