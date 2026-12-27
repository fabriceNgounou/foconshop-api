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
    title: 'Conditions pour livrer',
    text: [
      'Le livreur a au moins 18 ans. Ses informations, sa pièce d’identité et sa photo sont vraies et à jour.',
      'S’il utilise un véhicule à moteur, il a le permis, l’assurance et les papiers exigés par la loi.',
      `Son compte est personnel : il ne le prête à personne. Seul l’administrateur de ${company.name} valide un compte.`,
    ],
  },
  {
    title: 'Acceptation d’une livraison',
    text: [
      'Avant d’accepter, le livreur voit le quartier, les articles, le montant à encaisser et ce qu’il gagne. Ce montant ne baisse plus après son acceptation.',
      'Une livraison acceptée doit être faite. En cas d’empêchement, le livreur prévient tout de suite dans son espace ou par téléphone.',
    ],
  },
  {
    title: 'Étapes et preuve de livraison',
    text: [
      'Le livreur vérifie le colis quand il le récupère et signale tout de suite un colis abîmé ou incomplet. Il indique ensuite chaque étape au moment où elle a lieu : colis récupéré, en route, livré.',
      'À la remise, il demande au client son code et l’entre dans son espace. Il ne demande jamais ce code avant que le client ait son colis.',
      'Si le client ne veut plus le produit, le livreur annule la livraison dans son espace et écrit la vraie raison. Une fausse raison peut entraîner la fin du contrat.',
      'Si le client est absent ou refuse le colis, le livreur le signale et rapporte le colis le jour même, ou au plus tard le lendemain si le lieu de retour est fermé.',
    ],
  },
  {
    title: 'Garde du colis',
    text: [
      'Le livreur est responsable du colis depuis le moment où il indique l’avoir récupéré jusqu’à la remise au client ou au retour.',
      'Il n’ouvre pas le colis, ne l’utilise pas, ne le laisse pas sans surveillance et ne le confie à personne.',
    ],
  },
  {
    title: 'Perte, vol ou casse',
    text: [
      'Le livreur prévient dans l’heure, ou dès qu’il le peut, et explique par écrit ce qui s’est passé.',
      `Si la perte, le vol ou la casse vient de sa faute (négligence, colis laissé sans surveillance, non-respect de ce contrat, détournement), il rembourse à ${company.name} le prix des articles payé ou à payer par le client, sans autre pénalité.`,
      'Il ne rembourse rien si la cause ne vient pas de lui : vol avec violence ou vol malgré ses précautions, déclaré à la police ou à la gendarmerie sous 48 heures ; accident dont il n’est pas responsable, avec un justificatif ; défaut du produit ou mauvais emballage ; force majeure.',
      `Avant toute décision, ${company.name} écoute le livreur et lui envoie par écrit la raison et le montant. Le livreur a 7 jours pour répondre. Un paiement en plusieurs fois peut être convenu par écrit.`,
    ],
  },
  {
    title: 'Argent encaissé',
    text: [
      `L’argent payé par le client appartient à ${company.name}. Le livreur encaisse le montant exact affiché, sans rien demander de plus au client.`,
      'Il remet tout cet argent le jour même. S’il termine trop tard, il prévient et le remet le lendemain matin.',
      `${company.name} confirme chaque remise dans l’espace livreur, qui affiche toujours ce qui reste à remettre. Garder cet argent peut entraîner la fin du contrat et une plainte.`,
    ],
  },
  {
    title: 'Paiement du livreur',
    text: [
      'Le livreur reçoit, pour chaque commande livrée, le montant affiché quand il l’a acceptée. Ses frais (carburant, téléphone, entretien) sont compris dans ce montant.',
      `Si le client annule après l’acceptation du livreur, ${company.name} vérifie la raison et décide sous 7 jours de payer ou non cette livraison, selon le travail déjà fait. Un refus est expliqué par écrit.`,
      `${company.name} le paie au plus tard 7 jours après la livraison. Le livreur ne se paie pas lui-même sur l’argent encaissé.`,
      'Aucune somme n’est retirée de son paiement sans explication écrite et sans son accord ou une décision de justice.',
    ],
  },
  {
    title: 'Sécurité et respect',
    text: [
      'Le livreur respecte le code de la route, ne conduit pas après avoir bu ou pris une drogue et reste poli avec tous.',
      'Il peut refuser ou arrêter une livraison qui met sa sécurité en danger, et le signale. Il refuse tout objet interdit par la loi.',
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
      'Donner des informations justes sur chaque livraison, remettre un colis bien emballé et répondre au livreur en cas de problème.',
      'Confirmer sans attendre l’argent remis, payer chaque livraison dans le délai prévu et traiter tous les livreurs avec respect.',
      'Garder la pièce d’identité et la photo en sécurité, visibles seulement par l’administrateur, et s’en servir seulement pour vérifier l’identité du livreur, suivre ce contrat ou répondre à la justice. Le livreur peut demander à les voir, à les corriger ou, quand tout est réglé, à les faire supprimer.',
    ],
  },
  {
    title: 'Durée et fin du contrat',
    text: [
      `Le contrat commence quand ${company.name} valide le compte. Il n’a pas de date de fin.`,
      'Chacun peut l’arrêter à tout moment en prévenant l’autre par écrit 7 jours avant.',
      `${company.name} peut suspendre tout de suite un compte en cas de vol, fraude, argent non remis, danger ou faute grave. Elle donne la raison au livreur, qui peut répondre.`,
      'À la fin, le livreur rend les colis et l’argent, et reçoit ce qui lui est dû pour les livraisons déjà faites.',
    ],
  },
  {
    title: 'Désaccord',
    text: [
      'Le contrat suit la loi gabonaise. Les deux parties cherchent d’abord un accord pendant 15 jours. Sans accord, le tribunal compétent au Gabon décide.',
    ],
  },
  {
    title: 'Signature électronique',
    text: [
      'Le livreur signe à l’écran, avec son nom, la date et l’heure. Les deux parties acceptent que cette signature et les étapes enregistrées dans l’espace livreur servent de preuve. Chacune peut télécharger le contrat signé.',
    ],
  },
];

/** Change dès qu'un mot du contrat change : on ne signe que ce qu'on a lu. */
export const contractVersion = (articles: Article[]) =>
  createHash('sha256').update(JSON.stringify(articles)).digest('hex');
