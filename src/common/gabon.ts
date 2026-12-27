/**
 * Lieux livrés. Position des quartiers : © les contributeurs d'OpenStreetMap
 * (licence ODbL), relevée le 27/12/2026.
 */
const DISTRICTS: readonly (readonly [string, number, number])[] = [
  ['Acaé', 0.3476, 9.4742],
  ['Aéroport', 0.4615, 9.4101],
  ['Akébé Plaine', 0.3932, 9.4643],
  ['Akébé-Frontière', 0.3861, 9.463],
  ['Akébé-Kinguélé', 0.401, 9.4716],
  ['Akébé-Ville', 0.3958, 9.4583],
  ['Akémindjogoni', 0.4005, 9.4439],
  ['Akournam I', 0.3368, 9.5119],
  ['Akournam II', 0.3471, 9.5104],
  ['Alénakiri', 0.3064, 9.511],
  ['Alibandeng', 0.4559, 9.4275],
  ['Ambilambani', 0.3862, 9.46],
  ['Ambowè', 0.4456, 9.4339],
  ['Ancien Sobraga', 0.4206, 9.4502],
  ['Angondjé', 0.5288, 9.4144],
  ['Angondjé Village', 0.5116, 9.43],
  ['Atong-Abe', 0.4086, 9.4484],
  ['Atsibe-Ntsos', 0.4124, 9.4592],
  ['Avea', 0.4097, 9.4627],
  ['Avorbam', 0.5091, 9.3904],
  ['Awendjé', 0.3897, 9.4735],
  ['Awoungou', 0.3155, 9.5084],
  ['Baie des Cochons', 0.3972, 9.4508],
  ['Bambouchine', 0.4382, 9.5209],
  ['Baraka-Mission', 0.3747, 9.4576],
  ['Barakounda', 0.3243, 9.486],
  ['Bas de Gué-Gué', 0.4353, 9.4347],
  ['Bassin du PK5', 0.4056, 9.4744],
  ['Batavéa', 0.3847, 9.4515],
  ['Batterie 4', 0.4192, 9.4288],
  ['Beau-Séjour', 0.395, 9.4858],
  ['Bel-Air', 0.4503, 9.444],
  ['Belle-Vue', 0.395, 9.469],
  ['Bikélé', 0.4133, 9.5529],
  ['Bizango-Rail', 0.3935, 9.5286],
  ['Campagne', 0.4069, 9.4531],
  ['Centre-Ville', 0.391, 9.4443],
  ['Charbonnages', 0.4362, 9.4462],
  ['Cité Damas', 0.3851, 9.4793],
  ['Cité de la Caisse', 0.417, 9.4713],
  ['Cité de la Démocratie', 0.4334, 9.4559],
  ['Cité des Ambassadeurs', 0.4295, 9.4852],
  ['Cité Horizon', 0.4009, 9.5102],
  ['Cité Mébiame', 0.4125, 9.4664],
  ['Cocotiers', 0.4147, 9.4517],
  ["Derrière l'Hôpital", 0.3937, 9.4507],
  ['Derrière la Prison', 0.4238, 9.4389],
  ['Glass', 0.3771, 9.4533],
  ['Grand Village', 0.3091, 9.4953],
  ['Haut de Gué-Gué', 0.4294, 9.4295],
  ['IAI-Golf', 0.3677, 9.4822],
  ['Igoumie', 0.3652, 9.5197],
  ['Kosmoparc', 0.4037, 9.4654],
  ['La Nomba', 0.3429, 9.4899],
  ['Lalala-Dakar', 0.3722, 9.4703],
  ['Lalala-Droite', 0.3673, 9.4641],
  ['Lalala-Gauche', 0.369, 9.4721],
  ['Likouala-Moussaka', 0.3902, 9.4562],
  ['London', 0.3838, 9.4538],
  ['Louis', 0.4106, 9.4328],
  ['Malibé', 0.5437, 9.3789],
  ['Mikolongo', 0.4766, 9.4207],
  ['Mindoubé 1', 0.373, 9.4924],
  ['Mindoubé 2', 0.3817, 9.4942],
  ['Mindoubé 3', 0.3849, 9.5014],
  ['Mont-Bouët', 0.4017, 9.4493],
  ['Montagne-Sainte', 0.3969, 9.4439],
  ['Montalier', 0.4328, 9.5045],
  ['Nkembo', 0.4098, 9.4548],
  ['Nomba-Domaine', 0.3362, 9.4955],
  ['Nombakele', 0.3871, 9.4478],
  ['Nzeng Ayong', 0.4271, 9.4822],
  ['Okala', 0.4869, 9.4094],
  ['Oloumi', 0.3709, 9.4574],
  ['Ondogo', 0.4469, 9.4645],
  ['Owendo-Port', 0.2965, 9.4979],
  ['Ozangué', 0.3772, 9.4797],
  ['Ozoungué', 0.3529, 9.4775],
  ['Petit Paris', 0.397, 9.4536],
  ['Peyrie', 0.4013, 9.459],
  ['PK 10', 0.3931, 9.5072],
  ['PK 5', 0.4066, 9.4677],
  ['Plaine Niger', 0.3763, 9.4613],
  ['Plaine Orety', 0.414, 9.4371],
  ['Plein-Ciel', 0.3974, 9.4758],
  ['Pont-Nomba', 0.3391, 9.4768],
  ['Quaben', 0.4122, 9.4307],
  ['Rio', 0.4057, 9.4644],
  ['Sablière', 0.4861, 9.3916],
  ['Sibang', 0.4165, 9.4924],
  ['Smag', 0.3591, 9.4754],
  ['Sorbonne', 0.4039, 9.4548],
  ['Sotega', 0.4202, 9.4565],
  ['STFO', 0.4059, 9.4591],
  ['Tahiti', 0.4485, 9.4134],
  ['Terre-Nouvelle', 0.4024, 9.4798],
  ['Toulon', 0.3808, 9.4564],
  ['Trois Quartiers', 0.4244, 9.4287],
  ['Vallée Sainte-Marie', 0.404, 9.4401],
  ['Venez-Voir', 0.4034, 9.4623],
  ["Zone Industrielle d'Oloumi", 0.3798, 9.4677],
];

export const CITIES = [
  'Bitam',
  'Booué',
  'Cocobeach',
  'Fougamou',
  'Franceville',
  'Gamba',
  'Kango',
  'Koulamoutou',
  'Lambaréné',
  'Lastoursville',
  'Lébamba',
  'Makokou',
  'Mayumba',
  'Mitzic',
  'Moanda',
  'Mouila',
  'Mounana',
  'Ndendé',
  'Ndjolé',
  'Ntoum',
  'Okondja',
  'Omboué',
  'Oyem',
  'Port-Gentil',
  'Tchibanga',
] as const;

export const GREATER_LIBREVILLE = 'Grand Libreville';

/** À vol d'oiseau, en kilomètres : « proche » jusqu'à near, « loin » après mid. */
export const DISTANCE = { near: 3, mid: 7 } as const;

export const DISTRICT_NAMES = DISTRICTS.map(([name]) => name);
export const PLACE_NAMES: string[] = [...DISTRICT_NAMES, ...CITIES];

/** Tout ce que le site affiche dans ses listes de lieux. */
export const PLACES = {
  districts: DISTRICTS.map(([name, lat, lng]) => ({ name, lat, lng })),
  cities: CITIES,
  distance: DISTANCE,
};

const simplify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const BY_KEY = new Map(PLACE_NAMES.map((name) => [simplify(name), name]));

/** Nom officiel d'un lieu, ou null s'il n'est pas dans la liste. */
export const findPlace = (text?: string | null) =>
  (text && BY_KEY.get(simplify(text))) || null;

export const isDistrict = (place: string) => DISTRICT_NAMES.includes(place);

/** Entre une position GPS et le centre d'un quartier. */
export function kmFromPlace(
  place: string,
  lat: number,
  lng: number,
): number | null {
  const d = DISTRICTS.find(([name]) => name === place);
  return d ? Math.hypot(d[1] - lat, d[2] - lng) * 111.2 : null;
}

export function distanceKm(from: string, to: string): number | null {
  const a = DISTRICTS.find(([name]) => name === from);
  const b = DISTRICTS.find(([name]) => name === to);
  if (!a || !b) return null;
  // Libreville est sur l'équateur : un degré vaut 111 km dans les deux sens.
  return Math.hypot(a[1] - b[1], a[2] - b[2]) * 111.2;
}
