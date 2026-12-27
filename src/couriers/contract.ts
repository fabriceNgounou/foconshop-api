import { createHash } from 'crypto';

export interface Company {
  name: string;
  representative: string;
  address: string;
}
export interface Article {
  title: string;
  text: string[];
}

/**
 * Contrat signé par chaque livreur. Modèle à faire relire par un juriste au
 * Gabon. Un changement ici ne touche pas les contrats déjà signés : chacun
 * garde le texte exact qu'il a accepté.
 */
export const courierContract = (company: Company): Article[] => [
  {
    title: 'Objet',
    text: [
      `Le livreur récupère, transporte et remet aux clients les commandes que ${company.name} ou ses vendeurs lui proposent. Il encaisse le paiement du client quand la commande le prévoit.`,
    ],
  },
  {
    title: 'Un livreur indépendant',
    text: [
      'Le livreur travaille à son compte. Il est libre d’accepter ou de refuser chaque livraison, sans sanction, et peut travailler pour d’autres.',
      'Ce contrat n’est pas un contrat de travail. Le livreur s’occupe lui-même de ses déclarations, impôts et cotisations.',
    ],
  },
  {
    title: 'Dossier et conditions pour livrer',
    text: [
      'Le livreur a au moins 18 ans. Les informations et les documents qu’il donne sont vrais.',
      `Il peut envoyer un dossier incomplet. ${company.name} décide s’il peut commencer et lui demande la suite quand elle le veut, avec une date limite. S’il ne répond pas à temps, son compte peut être bloqué jusqu’à ce que le dossier soit complet.`,
      'S’il utilise une moto, une voiture ou un autre véhicule à moteur, il a le permis, l’assurance et les papiers exigés par la loi. Les contrôles et les amendes qui viennent de sa conduite ou de ses papiers sont à sa charge.',
      `Son compte est personnel : il ne le prête à personne. Seul l’administrateur de ${company.name} valide un compte.`,
    ],
  },
  {
    title: 'Acceptation d’une livraison',
    text: [
      'Avant d’accepter, le livreur voit le quartier, les articles et le montant à encaisser chez le client.',
      `Ce contrat ne fixe aucun prix. Le livreur et un membre de ${company.name} se mettent d’accord avant le départ. Ce qui est convenu est écrit dans l’espace livreur et ne change plus après le départ, sauf accord des deux.`,
      'Une livraison acceptée doit être faite. En cas d’empêchement, le livreur prévient tout de suite dans son espace, par appel ou par WhatsApp.',
    ],
  },
  {
    title: 'Trouver le client',
    text: [
      'Beaucoup de lieux n’ont ni nom de rue ni numéro. Le livreur appelle le client avant de partir, note un repère connu (carrefour, école, pharmacie, église, mosquée, commerce) et convient du lieu et de l’heure.',
      'Si le client change de lieu, le livreur prévient avant d’y aller quand cela allonge beaucoup le trajet.',
      `Pluie forte, route coupée, embouteillage, panne, coupure de réseau ou d’électricité : le livreur se met à l’abri avec le colis et prévient le client et ${company.name} dès qu’il le peut. Un retard de ce genre, signalé, n’est pas une faute.`,
    ],
  },
  {
    title: 'Étapes et preuve de livraison',
    text: [
      'Le livreur vérifie le colis quand il le récupère et signale tout de suite un colis abîmé ou incomplet. Il indique ensuite chaque étape au moment où elle a lieu : colis récupéré, en route, livré.',
      `À la remise, il demande au client le code de livraison que ${company.name} lui a donné et l’entre dans son espace. Il ne demande jamais ce code avant que le client ait son colis.`,
      'Il prend sur place une photo du lieu, assez claire pour le reconnaître : devanture, portail, carrefour ou repère. Il ne photographie personne sans son accord.',
      'Sans réseau, il garde le code et la photo, puis valide dès que le réseau revient.',
    ],
  },
  {
    title: 'Position GPS',
    text: [
      'Le livreur active le GPS de son téléphone et l’autorise dans son espace, du retrait du colis jusqu’à la remise ou au retour. La position confirme qu’il s’est rendu sur place.',
      'La position est enregistrée seulement pendant une livraison, quand son espace est ouvert. Elle n’est jamais relevée en dehors.',
      `Seul l’administrateur de ${company.name} voit les positions et les photos. Elles sont effacées 90 jours après la livraison, sauf si un compte reste à régler ou en cas de désaccord.`,
      'Si le GPS ne marche pas, le livreur le signale. Une position absente ou lointaine ne suffit pas, seule, à prouver une faute.',
    ],
  },
  {
    title: 'Client absent ou qui ne veut plus',
    text: [
      'Si le client ne répond pas, le livreur l’appelle au moins trois fois en 15 minutes, envoie un message, puis le signale.',
      'Si le client ne veut plus le produit, le livreur annule la livraison dans son espace et écrit la vraie raison. Une fausse raison peut entraîner la fin du contrat.',
      'Il rapporte le colis le jour même, ou au plus tard le lendemain si le lieu de retour est fermé ou la route impossible.',
      `${company.name} vérifie ce qui a déjà été fait et décide sous 7 jours si ce déplacement est payé. Un refus est expliqué par écrit.`,
    ],
  },
  {
    title: 'Garde du colis',
    text: [
      'Le livreur est responsable du colis depuis le moment où il indique l’avoir récupéré jusqu’à la remise au client ou au retour. Il le protège de la pluie, de la poussière et des chocs.',
      'Il n’ouvre pas le colis, ne l’utilise pas, ne le laisse pas sans surveillance et ne le confie à personne, sauf à une personne que le client désigne et qui donne le code.',
      'Un colis trop grand, trop lourd ou dangereux pour son véhicule doit être refusé ou signalé avant le départ.',
    ],
  },
  {
    title: 'Perte, vol ou casse',
    text: [
      'Le livreur prévient dans l’heure, ou dès qu’il le peut, et explique par écrit ou par message vocal ce qui s’est passé.',
      `Si la perte, le vol ou la casse vient de sa faute (négligence, colis laissé sans surveillance, non-respect de ce contrat, détournement), il rembourse à ${company.name} le prix des articles payé ou à payer par le client, sans autre pénalité.`,
      'Il ne rembourse rien si la cause ne vient pas de lui : vol avec violence ou vol malgré ses précautions, déclaré à la police ou à la gendarmerie sous 48 heures ; accident dont il n’est pas responsable, avec un justificatif ; défaut du produit ou mauvais emballage ; force majeure.',
      'En cas d’agression, il ne résiste pas : sa vie passe avant le colis et l’argent.',
      `Avant toute décision, ${company.name} écoute le livreur et lui envoie par écrit la raison et le montant. Le livreur a 7 jours pour répondre. Un paiement en plusieurs fois peut être convenu par écrit.`,
    ],
  },
  {
    title: 'Argent encaissé',
    text: [
      `L’argent payé par le client appartient à ${company.name}. Le livreur encaisse le montant exact affiché, sans rien demander de plus au client.`,
      'Il vérifie les billets devant le client et prévoit de la monnaie.',
      `Si le client paie par téléphone, l’argent va seulement sur un numéro donné par ${company.name}, jamais sur celui du livreur. Le colis est remis quand ${company.name} confirme l’avoir reçu.`,
      'Il remet tout cet argent le jour même. S’il termine trop tard ou si la route n’est pas sûre, il prévient et le remet le lendemain matin.',
      `${company.name} confirme chaque remise dans l’espace livreur, qui affiche toujours ce qui reste à remettre. Garder cet argent peut entraîner la fin du contrat et une plainte.`,
    ],
  },
  {
    title: 'Paiement du livreur',
    text: [
      `${company.name} paie au livreur ce qui a été convenu et écrit dans son espace, au plus tard 7 jours après la livraison. Le livreur ne se paie pas lui-même sur l’argent encaissé.`,
      'Aucune somme n’est retirée de son paiement sans explication écrite et sans son accord ou une décision de justice.',
    ],
  },
  {
    title: 'Sécurité et respect',
    text: [
      'Le livreur respecte le code de la route, porte un casque à moto, ne conduit pas après avoir bu ou pris une drogue et reste poli avec tous.',
      'Il peut refuser ou arrêter une livraison qui met sa sécurité en danger, surtout la nuit ou dans un lieu isolé, et le signale. Il peut proposer au client un lieu public.',
      'Il refuse tout objet interdit par la loi.',
    ],
  },
  {
    title: 'Informations des clients',
    text: [
      'Le nom, le téléphone et l’adresse du client servent seulement à la livraison. Le livreur ne les copie pas, ne les partage pas et ne recontacte pas le client pour autre chose.',
    ],
  },
  {
    title: `Engagements de ${company.name}`,
    text: [
      'Donner des informations justes sur chaque livraison, donner au client son code, remettre un colis bien emballé et répondre au livreur en cas de problème.',
      'Écrire sans attendre ce qui a été convenu, confirmer l’argent remis, payer dans le délai prévu et traiter tous les livreurs avec respect.',
      'Garder la pièce d’identité et la photo en sécurité, visibles seulement par l’administrateur, et s’en servir seulement pour vérifier l’identité du livreur, suivre ce contrat ou répondre à la justice. Le livreur peut demander à voir ses informations, à les corriger ou, quand tout est réglé, à les faire supprimer.',
    ],
  },
  {
    title: 'Durée et fin du contrat',
    text: [
      `Le contrat commence quand ${company.name} valide le compte. Il n’a pas de date de fin.`,
      'Chacun peut l’arrêter à tout moment en prévenant l’autre par écrit 7 jours avant. Un message WhatsApp compte comme un écrit.',
      `${company.name} peut suspendre tout de suite un compte en cas de vol, fraude, argent non remis, danger, dossier non complété à temps ou faute grave. Elle donne la raison au livreur, qui peut répondre.`,
      'À la fin, le livreur rend les colis et l’argent, et reçoit ce qui lui est dû pour les livraisons déjà faites.',
    ],
  },
  {
    title: 'Désaccord',
    text: [
      'Les deux parties se parlent d’abord et cherchent un accord pendant 15 jours. Elles peuvent demander l’aide d’une personne de confiance choisie ensemble.',
      'Le contrat suit la loi gabonaise. Sans accord, le tribunal compétent au Gabon décide.',
    ],
  },
  {
    title: 'Signature électronique',
    text: [
      'Le livreur signe à l’écran, avec son nom, la date et l’heure. Les deux parties acceptent que cette signature, les étapes, les codes, les photos et les positions enregistrés dans l’espace livreur servent de preuve. Chacune peut télécharger le contrat signé.',
    ],
  },
];

/** Change dès qu'un mot du contrat change : on ne signe que ce qu'on a lu. */
export const contractVersion = (articles: Article[]) =>
  createHash('sha256').update(JSON.stringify(articles)).digest('hex');
