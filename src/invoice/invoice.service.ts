import { Injectable } from '@nestjs/common';
import PDFDocument = require('pdfkit');
import { FOCONSHOP_LOGO_BASE64 } from './logo.base64';

export interface InvoicePdfData {
  invoiceRef: string;
  orderId: number;
  orderDate: Date;
  paid: boolean;
  customer: {
    name: string;
    email?: string | null;
    phone: string;
    /** Lieu de livraison, vide s'il se décide au téléphone */
    place?: string;
  };
  items: {
    name: string;
    quantity: number;
    unitPrice: number;
    total: number;
    originalUnitPrice?: number | null;
  }[];
  subtotal: number | null;
  discount: number;
  /** null : frais fixés au téléphone avec le client */
  deliveryFee: number | null;
  /** Jour et heures annoncés au client */
  deliveryDay: string | null;
  /** Jour souhaité et message du client, facultatifs */
  wish: string | null;
  note: string | null;
  /** Frais réglés avant l'envoi */
  deliveryPaid: boolean;
  totalAmount: number;
}

const LEFT = 40;
const RIGHT = 555;

@Injectable()
export class InvoiceService {
  // Les polices standard du PDF n'ont pas l'espace fine de toLocaleString.
  private money(amount: number) {
    return `${Math.round(amount)
      .toString()
      .replace(/\B(?=(\d{3})+$)/g, ' ')} FCFA`;
  }

  generateInvoicePdf(data: InvoicePdfData): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const text = (
        value: string,
        x: number,
        y: number,
        {
          size = 9,
          bold = false,
          color = '#333',
          width = 200,
          align = 'left' as 'left' | 'right' | 'center',
        } = {},
      ) =>
        doc
          .font(bold ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(size)
          .fillColor(color)
          .text(value, x, y, { width, align });
      const line = (y: number) =>
        doc
          .strokeColor('#E0E0E0')
          .lineWidth(0.5)
          .moveTo(LEFT, y)
          .lineTo(RIGHT, y)
          .stroke();

      doc.image(Buffer.from(FOCONSHOP_LOGO_BASE64, 'base64'), LEFT, 40, {
        width: 110,
      });
      text(data.paid ? 'Facture' : 'Bon de commande', 300, 45, {
        size: 22,
        bold: true,
        color: '#F97316',
        width: 255,
        align: 'right',
      });
      text(data.invoiceRef, 355, 75, { color: '#666', align: 'right' });

      text(`Commande n° ${data.orderId}`, LEFT, 150, { size: 11, bold: true });
      text(
        `Date : ${data.orderDate.toLocaleDateString('fr-FR', { timeZone: 'Africa/Douala' })}`,
        LEFT,
        168,
        { color: '#666' },
      );
      text(data.customer.name, 340, 150, { size: 11, bold: true, width: 215 });
      text(data.customer.phone, 340, 168, { color: '#666', width: 215 });
      const contact = [
        data.customer.email,
        data.customer.place,
        data.wish && !data.paid && `Souhaité : ${data.wish}`,
        data.note && !data.paid && `Message : ${data.note}`,
      ]
        .filter(Boolean)
        .join('\n');
      if (contact) {
        doc.font('Helvetica').fontSize(9);
        text(contact, 340, 182, { color: '#666', width: 215 });
      }
      // Une longue adresse repousse la suite au lieu de la recouvrir.
      const extra = Math.max(
        0,
        doc.heightOfString(contact, { width: 215 }) - 14,
      );
      text(
        `Paiement à la livraison : ${data.paid ? 'payé' : 'à régler à la réception'}`,
        LEFT,
        205 + extra,
        { bold: true, width: 400 },
      );

      let y = 240 + extra;
      const header = () => {
        text('Article', LEFT, y, { bold: true });
        text('Qté', 330, y, { bold: true, width: 40, align: 'right' });
        text('Prix', 380, y, { bold: true, width: 80, align: 'right' });
        text('Total', 465, y, { bold: true, width: 90, align: 'right' });
        y += 16;
        line(y);
        y += 8;
      };
      header();

      for (const item of data.items) {
        doc.font('Helvetica').fontSize(9);
        const height = Math.max(
          doc.heightOfString(item.name, { width: 280 }),
          item.originalUnitPrice ? 24 : 12,
        );
        if (y + height > 740) {
          doc.addPage();
          y = 50;
          header();
        }
        text(item.name, LEFT, y, { width: 280 });
        text(String(item.quantity), 330, y, { width: 40, align: 'right' });
        text(this.money(item.unitPrice), 380, y, { width: 80, align: 'right' });
        if (item.originalUnitPrice) {
          text(
            `au lieu de ${this.money(item.originalUnitPrice)}`,
            360,
            y + 12,
            {
              size: 7,
              color: '#999',
              width: 100,
              align: 'right',
            },
          );
        }
        text(this.money(item.total), 465, y, { width: 90, align: 'right' });
        y += height + 8;
        line(y - 4);
      }

      if (y > 660) {
        doc.addPage();
        y = 50;
      }
      y += 10;
      const total = (label: string, value: string, bold = false) => {
        text(label, 300, y, { bold, width: 130, size: bold ? 11 : 9 });
        text(value, 420, y, {
          bold,
          width: 135,
          align: 'right',
          size: bold ? 11 : 9,
        });
        y += bold ? 22 : 18;
      };
      total('Sous-total', this.money(data.subtotal ?? data.totalAmount));
      if (data.discount) total('Réduction', `- ${this.money(data.discount)}`);
      total(
        'Livraison',
        data.deliveryFee === null
          ? 'à confirmer'
          : data.deliveryFee === 0
            ? 'Gratuite'
            : this.money(data.deliveryFee),
      );
      const paidBefore =
        data.deliveryPaid && !data.paid ? (data.deliveryFee ?? 0) : 0;
      if (paidBefore) {
        total('Livraison déjà payée', `- ${this.money(paidBefore)}`);
      }
      total(
        data.paid ? 'Total payé' : 'Total à payer',
        this.money(data.totalAmount - paidBefore),
        true,
      );

      if (data.deliveryDay && !data.paid) {
        text(`Livraison prévue ${data.deliveryDay}`, LEFT, y + 10, {
          width: 515,
        });
      }
      text('Merci pour votre commande ! www.foconshop.com', LEFT, y + 30, {
        color: '#666',
        width: 515,
        align: 'center',
      });
      doc.end();
    });
  }
}
