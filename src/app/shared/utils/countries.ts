// Países como a API escreve (em inglês): nome em português e o código da bandeira (ISO 3166, em minúsculas;
// Inglaterra, Escócia e País de Gales com os códigos próprios "gb-eng", "gb-sct" e "gb-wls").
const COUNTRIES: Record<string, [name: string, code: string]> = {
  Brazil: ['Brasil', 'br'],
  Argentina: ['Argentina', 'ar'],
  Uruguay: ['Uruguai', 'uy'],
  Paraguay: ['Paraguai', 'py'],
  Colombia: ['Colômbia', 'co'],
  Chile: ['Chile', 'cl'],
  Ecuador: ['Equador', 'ec'],
  Peru: ['Peru', 'pe'],
  Bolivia: ['Bolívia', 'bo'],
  Venezuela: ['Venezuela', 've'],
  Mexico: ['México', 'mx'],
  USA: ['Estados Unidos', 'us'],
  Canada: ['Canadá', 'ca'],
  'Costa-Rica': ['Costa Rica', 'cr'],
  'Costa Rica': ['Costa Rica', 'cr'],
  Panama: ['Panamá', 'pa'],
  Honduras: ['Honduras', 'hn'],
  Guatemala: ['Guatemala', 'gt'],
  'El-Salvador': ['El Salvador', 'sv'],
  'El Salvador': ['El Salvador', 'sv'],
  Jamaica: ['Jamaica', 'jm'],
  Haiti: ['Haiti', 'ht'],
  Cuba: ['Cuba', 'cu'],
  Portugal: ['Portugal', 'pt'],
  Spain: ['Espanha', 'es'],
  France: ['França', 'fr'],
  Italy: ['Itália', 'it'],
  Germany: ['Alemanha', 'de'],
  Netherlands: ['Holanda', 'nl'],
  Belgium: ['Bélgica', 'be'],
  England: ['Inglaterra', 'gb-eng'],
  Scotland: ['Escócia', 'gb-sct'],
  Wales: ['País de Gales', 'gb-wls'],
  Ireland: ['Irlanda', 'ie'],
  Switzerland: ['Suíça', 'ch'],
  Austria: ['Áustria', 'at'],
  Croatia: ['Croácia', 'hr'],
  Serbia: ['Sérvia', 'rs'],
  Slovenia: ['Eslovênia', 'si'],
  Slovakia: ['Eslováquia', 'sk'],
  Montenegro: ['Montenegro', 'me'],
  'Bosnia and Herzegovina': ['Bósnia', 'ba'],
  Albania: ['Albânia', 'al'],
  Greece: ['Grécia', 'gr'],
  Turkey: ['Turquia', 'tr'],
  Türkiye: ['Turquia', 'tr'],
  Poland: ['Polônia', 'pl'],
  'Czech-Republic': ['República Tcheca', 'cz'],
  'Czech Republic': ['República Tcheca', 'cz'],
  Hungary: ['Hungria', 'hu'],
  Romania: ['Romênia', 'ro'],
  Bulgaria: ['Bulgária', 'bg'],
  Russia: ['Rússia', 'ru'],
  Ukraine: ['Ucrânia', 'ua'],
  Sweden: ['Suécia', 'se'],
  Norway: ['Noruega', 'no'],
  Denmark: ['Dinamarca', 'dk'],
  Finland: ['Finlândia', 'fi'],
  Angola: ['Angola', 'ao'],
  Mozambique: ['Moçambique', 'mz'],
  'Cape-Verde-Islands': ['Cabo Verde', 'cv'],
  'Cape Verde Islands': ['Cabo Verde', 'cv'],
  'Guinea-Bissau': ['Guiné-Bissau', 'gw'],
  Guinea: ['Guiné', 'gn'],
  'Equatorial-Guinea': ['Guiné Equatorial', 'gq'],
  'Equatorial Guinea': ['Guiné Equatorial', 'gq'],
  'Sao-Tome-and-Principe': ['São Tomé e Príncipe', 'st'],
  Morocco: ['Marrocos', 'ma'],
  Algeria: ['Argélia', 'dz'],
  Tunisia: ['Tunísia', 'tn'],
  Egypt: ['Egito', 'eg'],
  Ghana: ['Gana', 'gh'],
  Nigeria: ['Nigéria', 'ng'],
  Cameroon: ['Camarões', 'cm'],
  Senegal: ['Senegal', 'sn'],
  Mali: ['Mali', 'ml'],
  Gambia: ['Gâmbia', 'gm'],
  "Côte d'Ivoire": ['Costa do Marfim', 'ci'],
  'Ivory Coast': ['Costa do Marfim', 'ci'],
  'Congo DR': ['RD Congo', 'cd'],
  Congo: ['Congo', 'cg'],
  Gabon: ['Gabão', 'ga'],
  'South-Africa': ['África do Sul', 'za'],
  'South Africa': ['África do Sul', 'za'],
  Japan: ['Japão', 'jp'],
  'South-Korea': ['Coreia do Sul', 'kr'],
  'South Korea': ['Coreia do Sul', 'kr'],
  China: ['China', 'cn'],
  Israel: ['Israel', 'il'],
  Iran: ['Irã', 'ir'],
  Australia: ['Austrália', 'au'],
};

const FLAG = (code: string) => `https://media.api-sports.io/flags/${code}.svg`;

export interface Country {
  /** Nome em português ("Brazil" vira "Brasil"); o que não está na lista fica como veio. */
  name: string;
  /** Bandeira (SVG); `null` para país fora da lista. */
  flag: string | null;
}

/** País de um jogador como o site mostra: nome em português e a bandeira. */
export function country(name: string | null): Country | null {
  if (!name) return null;
  const known = COUNTRIES[name];
  return known ? { name: known[0], flag: FLAG(known[1]) } : { name, flag: null };
}

/** Nome do país em português ("Brazil" vira "Brasil"). */
export function countryName(name: string | null): string | null {
  return country(name)?.name ?? null;
}
