import { ApiError } from '../api/validation.mjs';

export const SHOP_CATEGORIES = Object.freeze(['pet', 'banner', 'frame']);
export const DEFAULT_MAX_ID = 'max-default';
export const GIFT_2026_ID = 'max-2026';
export const GIFT_2026_CUTOFF = '2026-12-31';

const items = [
  { id: DEFAULT_MAX_ID, name: 'Max Maximum', category: 'pet', price: 0,
    description: 'O seu companheiro da Maximum. Disponível gratuitamente para toda a equipe.', included: true },
  { id: 'banner-merry-christmas', name: 'Merry Christmas', category: 'banner', price: 3600,
    description: 'Neve, renas e presentes para deixar o seu perfil no clima do Natal.' },
  { id: 'max-santa', name: 'Papai Noel · Merry Christmas', category: 'pet', price: 4800,
    description: 'O Max de Papai Noel, com um saco cheio de presentes.' },
  { id: 'max-snowman', name: 'SnowMan', category: 'pet', price: 5400,
    description: 'Um boneco de neve cheio de personalidade, com cartola e cachecol.' },
  { id: 'max-elf', name: 'Ajudante de Papai Noel', category: 'pet', price: 6600,
    description: 'Vista o Max de elfo e espalhe a alegria do Natal.' },
  { id: GIFT_2026_ID, name: 'Max 2026', category: 'pet', price: 0,
    description: 'Um presente permanente para quem tem admissão na Maximum até 31/12/2026.', exclusive: true },
  { id: 'frame-merry-christmas', name: 'Merry Christmas · Globo de neve', category: 'frame', price: 1800,
    description: 'Um globo de neve para emoldurar a sua foto de perfil.' },
  { id: 'banner-matrix', name: 'Matriz', category: 'banner', price: 11400,
    description: 'Uma chuva de códigos verdes para dar um visual digital ao seu perfil.' },
  { id: 'max-blueman', name: 'BlueMan', category: 'pet', price: 29400,
    description: 'O Max com um visual azul marcante e roupa preta para acompanhar você.' },
  { id: 'banner-medieval', name: 'Medieval', category: 'banner', price: 12600,
    description: 'Acompanhe o Max em uma aventura entre castelos, estandartes e uma vila medieval.' },
  { id: 'max-matriz', name: 'Matriz', category: 'pet', price: 17400,
    description: 'O Max de sobretudo preto e óculos escuros.' },
  { id: 'max-verao', name: 'Verão', category: 'pet', price: 11400,
    description: 'Camisa tropical, chapéu de palha e protetor solar para um dia de verão.' },
  { id: 'max-nerd', name: 'Nerd', category: 'pet', price: 9600,
    description: 'O Max de suéter, com cadernos, mochila e fones de ouvido.' },
  { id: 'max-dinossauro', name: 'Dinossauro', category: 'pet', price: 20400,
    description: 'Uma fantasia verde com garras, espinhos e cauda de dinossauro.' },
  { id: 'max-formatura', name: 'Formatura', category: 'pet', price: 12600,
    description: 'O Max de beca e capelo, com o diploma na mão.' },
  { id: 'max-vaca', name: 'Fantasia de Vaca', category: 'pet', price: 14400,
    description: 'O Max com uma fantasia malhada e um sino dourado.' },
  { id: 'frame-matriz', name: 'Matriz', category: 'frame', price: 3000,
    description: 'Um aro verde com códigos digitais e óculos escuros.' },
  { id: 'frame-verao', name: 'Verão', category: 'frame', price: 3600,
    description: 'Sol, flores tropicais e prancha de surfe ao redor da foto.' },
  { id: 'frame-formatura', name: 'Formatura', category: 'frame', price: 2400,
    description: 'Um contorno azul e dourado com capelo e diploma.' },
  { id: 'frame-nave-vaca', name: 'Nave puxando a vaca', category: 'frame', price: 4800,
    description: 'Uma nave puxa a vaquinha para o alto em um feixe de luz verde.' },
  { id: 'max-jiujitsu', name: 'Jiujitsu', category: 'pet', price: 18000,
    description: 'O Max de quimono branco e faixa vermelha no tatame.' },
  { id: 'max-corredor', name: 'Corredor', category: 'pet', price: 15000,
    description: 'O Max de viseira e colete de hidratação para a corrida.' },
  { id: 'max-ciclista', name: 'Ciclista', category: 'pet', price: 11400,
    description: 'Capacete, luvas e bicicleta de estrada para o Max.' },
  { id: 'max-jogador', name: 'Jogador', category: 'pet', price: 13800,
    description: 'O Max com a camisa 10 e a bola no pé.' },
  { id: 'frame-rio-de-janeiro', name: 'Rio de Janeiro', category: 'frame', price: 5400,
    description: 'O Cristo Redentor e o Pão de Açúcar emolduram a sua foto.' },
  { id: 'frame-diversoes', name: 'Diversões', category: 'frame', price: 3600,
    description: 'Um parque com roda-gigante e montanha-russa ao redor da sua foto.' },
  { id: 'frame-futebol', name: 'Futebol', category: 'frame', price: 2400,
    description: 'Um contorno de estádio com taça, bandeiras e torcida.' },
  { id: 'banner-futebol', name: 'Futebol', category: 'banner', price: 4800,
    description: 'Vista panorâmica de uma partida em um estádio iluminado.' },
  { id: 'banner-max-pirata', name: 'Max Pirata', category: 'banner', price: 10800,
    description: 'Um navio pirata se aproxima da ilha onde um baú de tesouro repousa na areia.' },
  { id: 'banner-max-samurai', name: 'Max Samurai', category: 'banner', price: 16800,
    description: 'Cerejeiras em flor emolduram o monte Fuji e um torii à beira do rio.' },
  { id: 'banner-max-velho-oeste', name: 'Max Velho Oeste', category: 'banner', price: 11400,
    description: 'A última luz do dia ilumina a rua de terra e as fachadas de madeira do Velho Oeste.' },
  { id: 'banner-max-intergalactico', name: 'Max Intergaláctico', category: 'banner', price: 19200,
    description: 'Uma nave cruza o céu de um planeta com cristais luminosos e luas no horizonte.' },
  { id: 'banner-max-cyberpunk', name: 'Max Cyberpunk', category: 'banner', price: 18000,
    description: 'As luzes de neon de uma cidade futurista se refletem no canal.' },
  { id: 'banner-max-jurassico', name: 'Max Jurássico', category: 'banner', price: 17400,
    description: 'Dinossauros percorrem um vale entre uma cachoeira e um vulcão em erupção.' },
  { id: 'banner-max-feiticeiro', name: 'Max Feiticeiro', category: 'banner', price: 21000,
    description: 'Uma ponte de pedra leva a um castelo entre nuvens e ilhas flutuantes.' },
  { id: 'banner-max-carioca', name: 'Max Carioca', category: 'banner', price: 8400,
    description: 'Uma vista da orla do Rio de Janeiro, com o Cristo Redentor e o Pão de Açúcar.' },
  { id: 'banner-max-acampamento', name: 'Max Acampamento', category: 'banner', price: 7200,
    description: 'Uma fogueira entre barracas ilumina a margem do lago sob um céu estrelado.' },
  { id: 'banner-max-diversoes', name: 'Max Diversões', category: 'banner', price: 9000,
    description: 'Carrossel, roda-gigante e montanha-russa acendem suas luzes ao pôr do sol.' },
  { id: 'banner-max-domador-de-dragoes', name: 'Max Domador de Dragões', category: 'banner', price: 30000,
    description: 'Um dragão sobrevoa o vale entre um castelo e um vulcão.' },
  { id: 'banner-max-olimpo', name: 'Max Olimpo', category: 'banner', price: 27000,
    description: 'Escadarias de mármore levam aos templos dourados do Olimpo acima das nuvens.' },
  { id: 'banner-max-atlantida', name: 'Max Atlântida', category: 'banner', price: 25200,
    description: 'Um palácio submerso surge entre colunas antigas, corais e cardumes.' },
  { id: 'max-pirata', name: 'Max Pirata', category: 'pet', price: 13200,
    description: 'Chapéu de capitão, tapa-olho e camisa listrada para o Max embarcar na aventura.' },
  { id: 'max-explorador', name: 'Max Explorador', category: 'pet', price: 24000,
    description: 'Com mochila, binóculos e bússola, o Max está pronto para a trilha.' },
  { id: 'max-formula-1', name: 'Max Fórmula 1', category: 'pet', price: 19200,
    description: 'Macacão de corrida preto e vermelho com capacete de viseira quadriculada.' },
  { id: 'max-samurai', name: 'Max Samurai', category: 'pet', price: 22800,
    description: 'Armadura vermelha e dourada com um elmo de samurai.' },
  { id: 'max-cavaleiro-real', name: 'Max Cavaleiro Real', category: 'pet', price: 30000,
    description: 'Armadura prateada com flores de lis, capa vermelha e elmo com penacho.' },
];

export const SHOP_CATALOG = Object.freeze(items.map(item => Object.freeze({
  ...item, imageUrl: `/assets/maximum-shop/${item.id}.png`, permanent: true,
})));

const byId = new Map(SHOP_CATALOG.map(item => [item.id, item]));

export function shopItem(id) {
  if (typeof id !== 'string' || !byId.has(id)) {
    throw new ApiError(400, 'MAXHUB_SHOP_ITEM', 'Selecione um item disponível na Loja Maximum.');
  }
  return byId.get(id);
}

export function shopCategory(value) {
  if (!SHOP_CATEGORIES.includes(value)) {
    throw new ApiError(400, 'MAXHUB_SHOP_CATEGORY', 'Selecione roupas para o Max, banners ou contornos de foto.');
  }
  return value;
}

export function admissionDay(value) {
  const day = value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString().slice(0, 10) : value;
  if (typeof day !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

export function gift2026Eligibility(admission, today, owned = false) {
  const admissionDate = admissionDay(admission);
  const eligible = Boolean(admissionDate && admissionDate <= GIFT_2026_CUTOFF && admissionDate <= today);
  let reason = '';
  if (owned) reason = 'Este presente já é seu e ficará no seu inventário para sempre.';
  else if (!admissionDate) reason = 'Peça ao RH para completar a sua data de admissão e verificar o presente 2026.';
  else if (admissionDate > GIFT_2026_CUTOFF) reason = 'Presente exclusivo para quem tem admissão até 31/12/2026.';
  else if (admissionDate > today) reason = 'O presente ficará disponível a partir da sua data de admissão.';
  else reason = 'Presente gratuito e permanente para você que faz parte da Maximum até 2026.';
  return { eligible, owned, admissionDate, reason };
}
