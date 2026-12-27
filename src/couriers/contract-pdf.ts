import { CourierProfile } from '@prisma/client';
import { Article, Company } from './contract';
import PDFDocument = require('pdfkit'); // eslint-disable-line @typescript-eslint/no-require-imports

const date = (value: Date) =>
  new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Libreville',
    dateStyle: 'long',
    timeStyle: 'short',
  })
    .format(value)
    // Espace fine : absente de la police du PDF.
    .replace(/[\u202f\u00a0]/g, ' ');

type Signed = Pick<
  CourierProfile,
  | 'fullName'
  | 'birthDate'
  | 'address'
  | 'phone'
  | 'idType'
  | 'idNumber'
  | 'vehicle'
  | 'plate'
  | 'signature'
  | 'signedAt'
  | 'approvedAt'
> & { company: unknown; contract: unknown };

/** Le livreur a signé avant de donner cette information. */
const LATER = '(à compléter)';

/** Le contrat tel qu'il a été signé, avec les deux parties. */
export function contractPdf(courier: Signed): Promise<Buffer> {
  const company = courier.company as Company;
  const articles = courier.contract as Article[];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const title = (text: string, size = 11) =>
      doc.font('Helvetica-Bold').fontSize(size).text(text);
    const body = (text: string) =>
      doc
        .font('Helvetica')
        .fontSize(10)
        .text(text, { lineGap: 2 })
        .moveDown(0.4);

    title('Contrat de livraison', 18);
    doc.moveDown();
    title('Entre');
    body(
      `${company.name}, ${company.address}, représentée par ${company.representative},`,
    );
    title('Et le livreur');
    body(
      `${courier.fullName}, né(e) le ${courier.birthDate?.split('-').reverse().join('/') ?? LATER}, demeurant à ${courier.address ?? LATER}, téléphone ${courier.phone}, pièce d’identité (${courier.idType ?? LATER}) n° ${courier.idNumber ?? LATER}, véhicule : ${courier.vehicle ?? LATER}${courier.plate ? ` (${courier.plate})` : ''}.`,
    );
    doc.moveDown(0.5);
    articles.forEach((article, i) => {
      if (doc.y > 720) doc.addPage();
      title(`${i + 1}. ${article.title}`);
      doc.moveDown(0.2);
      article.text.forEach(body);
      doc.moveDown(0.3);
    });

    if (doc.y > 560) doc.addPage();
    doc.moveDown();
    title('Signatures', 13);
    doc.moveDown(0.5);
    const top = doc.y;
    doc.font('Helvetica-Bold').fontSize(10).text('Le livreur', 50, top);
    doc
      .font('Helvetica')
      .text(
        `${courier.fullName}\nLu et accepté le ${date(courier.signedAt)}`,
        50,
        top + 15,
        { width: 230 },
      );
    doc.image(
      Buffer.from(courier.signature.split(',')[1], 'base64'),
      50,
      top + 48,
      { fit: [220, 90] },
    );
    doc
      .font('Helvetica-Bold')
      .text(`Pour ${company.name}`, 315, top, { width: 230 });
    doc
      .font('Helvetica')
      .text(
        courier.approvedAt
          ? `${company.representative}\nCompte validé et contrat accepté le ${date(courier.approvedAt)}`
          : 'En attente de validation : ce contrat n’a pas encore commencé.',
        315,
        top + 15,
        { width: 230 },
      );
    doc.end();
  });
}
