import { createHash } from 'node:crypto';
import { importClubFields } from './catalog.mjs';

// This version is applied once. Administrator edits and removals survive restarts.
export const MAXIMUM_CLUB_SEED_VERSION = 'maximum-2026-12-01';
const NAMESPACE = Buffer.from('68405ccbf2ba4f999b2c22a5d895d9e5', 'hex');

export function maximumClubId(key) {
  const bytes = createHash('sha1').update(NAMESPACE).update(key).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Information supplied by Maximum on 01/12/2026. No inferred prices or locations.
const internalBenefits = [
  ['sesi', 'Clube de Lazer Sesi Campestre', 'Lazer & Bem Estar', 'Lazer para você e sua família',
    'Um clube completo com opções de lazer, esporte, convivência e bem-estar para você e sua família.',
    'Entre em contato com o RH para receber todas as informações e verificar a melhor opção para você e sua família.\nDesconto mensal em folha do colaborador mediante o plano escolhido.'],
  ['starbem', 'StarBem', 'Saúde & Bem Estar', 'Gratuito para colaboradores e até 2 dependentes',
    'Plataforma completa de cuidado com a saúde física e emocional dos colaboradores e de suas famílias, com acesso rápido, prático e humanizado a profissionais de saúde reais.',
    'Totalmente gratuito para colaboradores e dependentes. Limite de 2 dependentes por colaborador.'],
  ['plano-saude', 'Plano de Saúde e Odontológico', 'Saúde', 'Disponível após 90 dias de admissão',
    'Cobertura completa em saúde e odontologia para você e sua família.',
    'O colaborador poderá solicitar ao setor de Departamento Pessoal após completar 90 dias da admissão.'],
  ['academia', 'Auxílio Academia', 'Bem-estar', 'Reembolso de R$ 50,00 por mês',
    'Estimulando a vida saudável e o bem-estar dos colaboradores.',
    'Apresente ao setor de Departamento Pessoal o comprovante de pagamento da academia para obter o reembolso mensal de R$ 50,00.'],
  ['alimentacao', 'Cartão Alimentação', 'Alimentação', 'R$ 500,00 todo 5º dia útil',
    'Apoio para suas refeições diárias. A partir de setembro, colaboradores Maximum passam a utilizar o cartão iFood, com vantagens e flexibilidade.',
    'Todo 5º dia útil é depositado o valor de R$ 500,00.\nSofrerão descontos os dias em que ocorrerem faltas.'],
  ['espaco', 'Espaço de Descanso e Lazer', 'Ambiente', 'Um espaço para fazer uma pausa',
    'Áreas dedicadas ao relaxamento e a momentos de bem-estar.',
    'Espaços para descanso, leitura e jogos.'],
  ['frutas', 'Lanches e Frutas', 'Alimentação', 'Disponíveis diariamente',
    'Lanches e frutas disponíveis nos horários de café e almoço.',
    'Todos os dias oferecemos banana, maçã e laranja.'],
  ['aniversario', 'Day Off Aniversário', 'Reconhecimento', '1 dia de folga no mês do aniversário',
    'Seu dia especial com a gente.',
    'O colaborador tem direito a 1 dia de folga no mês de seu aniversário. Alinhe diretamente com seu gestor. A Maximum pede priorização na sexta-feira ou na segunda-feira.'],
  ['saida', 'Saída Antecipada', 'Qualidade de vida', 'Sextas-feiras às 16h',
    'Mais tempo para você e mais qualidade de vida.',
    'Saída às 16h nas sextas-feiras.\nExceção: na última sexta do mês, realizamos a festa dos aniversariantes e a liberação acontece às 17h.'],
  ['acelerador', 'Acelerador Maximum', 'Desenvolvimento', 'Desenvolvimento de líderes e equipes',
    'Programa de desenvolvimento para apoiar sua jornada e crescimento na Maximum.',
    '• Plataforma Feedz — Jornada do colaborador;\n• Grupos de Estudos;\n• Plano de Carreira Estruturado;\n• Programas de Desenvolvimento;\n• Escuta Ativa e Feedbacks Constantes;\n• Treinamentos internos e externos.'],
  ['ferias', 'Bonificação de Férias', 'Reconhecimento', 'R$ 150,00 ou R$ 200,00 conforme assiduidade',
    'Bonificação de férias de acordo com a assiduidade no último período aquisitivo.',
    'R$ 150,00 para assiduidade igual ou superior a 90%.\nR$ 200,00 para assiduidade igual ou superior a 95%.\nPeríodo avaliado: último período aquisitivo.\n\nAssiduidade (%) = (Horas efetivamente cumpridas ÷ Horas previstas de trabalho) × 100. As horas previstas correspondem à carga horária contratual do colaborador durante o período avaliado.\n\nOcorrências que reduzem o índice:\n• Atestados médicos de horas;\n• Entradas tardias não justificadas superiores a 5 minutos;\n• Faltas injustificadas;\n• Esquecimento de registro de ponto não regularizado no prazo estabelecido pelo DP.'],
  ['crc', 'CRC Ativo', 'Profissional', 'Pagamento da taxa anual',
    'Pagamento da taxa anual para CRC ativo.', 'Benefício destinado ao CRC ativo.'],
  ['cafe', 'Lanche Especial', 'Experiência', 'Café Especial toda sexta-feira',
    'Todas as sextas temos nosso Café Especial, preparado com carinho para proporcionar um momento especial ao time #Maximum.',
    'Realizado às sextas-feiras.'],
  ['indicacao', 'Indicação Amigo(a)', 'Indicação', 'Bonificações aos 3, 6 e 12 meses',
    'Oportunidade de ganho extra pela indicação de amigos para contratação na Maximum.',
    'A bonificação é válida apenas para candidatos que ainda não tenham realizado processo seletivo com a Maximum.\nBonificações conforme o tempo de permanência do amigo contratado:\n• 3 meses: R$ 200,00;\n• 6 meses: R$ 300,00;\n• 12 meses: R$ 500,00.'],
  ['tempo-casa', 'Bonificação Tempo de Casa', 'Reconhecimento', 'Reconhecimento progressivo pela sua trajetória',
    'Celebramos sua história e seu tempo de casa na Maximum.',
    '• 5 anos: 50% do salário mínimo;\n• 8 anos: 80% do salário mínimo;\n• 10 anos: 100% do salário mínimo;\n• 15 anos: computador + 2 chimarrão;\n• 18 anos: moto elétrica.'],
  ['conexao', 'Conexão Maximum', 'Cultura', 'Em construção — novidades em breve',
    'Celebração do tempo de casa com experiências exclusivas para nossos veteranos.',
    'Em construção. Em breve divulgaremos!'],
];

// key, name, category, offer, full conditions, address, phone, optional metadata
const partnerOffers = [
  ['abremor', 'Abremor', 'Casa & Decoração', '15% dinheiro/Pix · 5% cartão', '15% de desconto para pagamentos em dinheiro ou Pix. 5% no cartão, podendo parcelar.', 'R. Américo Lobo, 1022 - Manoel Honório, Juiz de Fora - MG', '(32) 98803-9334'],
  ['algo-pet', 'Algo+ Pet Shop', 'Cuidado Pet', '10% no dinheiro ou Pix', '10% de desconto para pagamentos em dinheiro ou Pix. Válido para compras de produtos e serviços de banho e tosa.', 'R. dos Inconfidentes, 18 - Manoel Honório, Juiz de Fora - MG', '(32) 99881-9573'],
  ['arte-pharma', 'Arte Pharma Manipulação', 'Saúde e Bem Estar', '10% à vista', '10% de desconto para compras à vista em produtos e medicamentos manipulados.', 'Av. Gov. Valadares, 451 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['boi-bom', 'Açougue Boi Bom', 'Alimentação e Lazer', '5% no dinheiro', '5% de desconto para pagamento em dinheiro.', 'Av. Gov. Valadares, 453 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['bela-sensacao', 'Bela Sensação Moda Íntima', 'Moda', '15% dinheiro · 10% cartão', '15% no dinheiro e 10% no cartão em compras a partir de R$ 100,00.', 'R. Américo Luz, 327 - LJ 04 - Manoel Honório, Juiz de Fora - MG, 36045-010'],
  ['cafe-bolo', 'Café com Bolo', 'Alimentação', '10% no dinheiro ou Pix', '10% de desconto no dinheiro ou Pix para a compra de qualquer produto do estabelecimento.', 'R. Américo Luz, 325, Juiz de Fora - MG', '(32) 3321-5433'],
  ['criador', 'Casa do Criador', 'Agropecuária', '5% + entrega grátis na Maximum', '5% de desconto na compra de qualquer produto, em qualquer forma de pagamento. Entrega grátis no endereço da Maximum.', 'Av. Barão do Rio Branco, 490 - Manoel Honório, Juiz de Fora - MG, 36045-120'],
  ['divino-buque', 'Divino Buquê', 'Floricultura', '5% + entrega grátis na Maximum', '5% para pagamentos via Pix ou dinheiro, além de entrega grátis na Maximum. Flores e presentes para surpreender alguém especial e celebrar momentos importantes.', 'R. Américo Lobo, 1130 - Manoel Honório, Juiz de Fora - MG', '(32) 99121-0782', { locationNote: 'Próximo à Maximum.' }],
  ['renata', 'Dra. Renata Lima', 'Saúde', '20% em procedimentos dentários', '20% de desconto em qualquer procedimento dentário, no dinheiro, Pix ou cartões. Cuidado com o sorriso, saúde, autoestima e bem-estar.', 'Centro, Juiz de Fora - MG', '(32) 98857-3160', { instagram: 'https://www.instagram.com/drarenatalima/', locationNote: 'Região informada pela parceira. Endereço completo a confirmar antes de ir.' }],
  ['drogalessa', 'Drogalessa Farmácia', 'Saúde e Bem Estar', 'Compras Maximum', 'Compras Maximum com desconto mensal. Consulte o parceiro para os detalhes e percentuais da condição.', 'Av. Barão do Rio Branco, 520 - Manoel Honório, Juiz de Fora - MG, 36045-120'],
  ['drogaria-manoel', 'Drogaria Manoel Honório', 'Saúde e Bem Estar', '10% perfumaria · até 50% genéricos', '10% de desconto em perfumarias e até 50% de desconto em genéricos.', 'Praça Alfredo Lage, 60 - Mariano Procópio, Juiz de Fora - MG, 36045-050'],
  ['estacio', 'Faculdade Estácio de Sá', 'Educação', '80% em cursos', 'Colaboradores Maximum e seus dependentes legais possuem 80% de desconto em cursos livres, graduação e pós-graduação. Pagamento em dinheiro, Pix ou cartões.', 'Av. Pres. João Goulart, 600 - Cruzeiro do Sul, Juiz de Fora - MG, 36030-900', '(32) 3211-7730'],
  ['farmagenerica', 'Farmagenérica Manipulação', 'Saúde e Bem Estar', '20% em manipulados', '20% de desconto em produtos e medicamentos manipulados.', 'R. Américo Lôbo, 1145 - Manoel Honório, Juiz de Fora - MG, 36045-050'],
  ['grego', 'Grego do Romero', 'Alimentação', '10% dinheiro/Pix · 5% cartão', 'Desconto para qualquer produto do estabelecimento: 10% no dinheiro ou Pix e 5% no cartão. Churrasco grego, opções com bacon, queijo coalho e gorgonzola, bebidas e combos para compartilhar com a família.', 'R. Américo Lôbo, 1268, Juiz de Fora - MG', '(32) 99801-0968'],
  ['igor', 'Igor Vieira Personal Trainer', 'Saúde e Bem Estar', 'Condições para aulas individuais e em grupo', 'Descontos diferenciados para aulas individuais e em grupos. Consulte o profissional para valores e disponibilidade.', '', '(32) 98805-1473', { locationNote: 'Atendimento personalizado. Local a combinar com o profissional.' }],
  ['la-bia', 'La Bia Doceria', 'Alimentação e Lazer', 'Condição a confirmar', 'Condição especial para colaboradores Maximum. Condições comerciais a confirmar com o parceiro.', 'Av. Vasconcelos, 70 - Passos, Juiz de Fora - MG, 36026-480'],
  ['isabella', 'Loja Isabella Rocha', 'Moda', '10% em sapatos', '10% de desconto na compra de qualquer produto, em qualquer forma de pagamento.', 'Av. Gov. Valadares, 545 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['natura', 'Loja Natura', 'Saúde e Bem Estar', '15%, 25% e 35% em selecionados', 'Descontos de 15%, 25% e 35% em produtos selecionados, de acordo com a categoria.', 'Av. Gov. Valadares, 369 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['luigi', 'Luigi Sorveteria', 'Alimentação e Lazer', '10% no self-service', '10% de desconto para consumo no self-service, em qualquer forma de pagamento.', 'Av. Gov. Valadares, 541 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['marshmallow', 'Marshmallow Infantil', 'Moda', '15% à vista · 10% cartão', '15% de desconto para pagamento à vista e 10% no cartão.', 'Av. Gov. Valadares, 493 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['mary-kay', 'Mary Kay - Consultora Isabela', 'Saúde e Bem Estar', '10% em produtos', '10% de desconto em qualquer compra de produtos com a consultora Isabela.', '', '', { locationNote: 'Local de atendimento e contato a confirmar com o RH.' }],
  ['medicamentos-populares', 'Medicamentos Populares', 'Saúde e Bem Estar', 'Parcelamento em até 6x', 'Compras parceladas em até 6x no cartão.', 'Praça Alfredo Lage, 28 - Manoel Honório, Juiz de Fora - MG, 36045-040'],
  ['monterrey', 'Monterrey Hamburgueria', 'Alimentação e Lazer', '20% em qualquer consumo', '20% de desconto em qualquer consumo.', 'R. Padre João Emílio, 60 - Passos, Juiz de Fora - MG, 36026-440'],
  ['horti-fruti', 'O Melhor do Horti Fruti', 'Alimentação', '10% no dinheiro', '10% de desconto no dinheiro para compras de qualquer produto oferecido pelo estabelecimento.', 'Av. Gov. Valadares, 570 - Lj 3 - Manoel Honório, Juiz de Fora - MG, 36051-550', '(21) 99146-0693'],
  ['pastel-burguer', 'Pastel Burguer Lanches', 'Alimentação e Lazer', '10% + cartão fidelidade', '10% em qualquer consumo + cartão fidelidade. Com o cartão preenchido, o colaborador tem direito a 1 pastel + suco.', 'Av. Gov. Valadares - Manoel Honório, Juiz de Fora - MG, 36045-050', '', { locationNote: 'Número não informado. Confirme a localização do estabelecimento antes de ir.' }],
  ['point-nobre', 'Point Nobre Churrascaria e Pizzaria', 'Alimentação e Lazer', '10% dinheiro · 5% Pix/cartão', '10% em qualquer consumo, incluindo rodízio, para pagamento em dinheiro. 5% para pagamento em cartão ou Pix.', 'Av. Gov. Valadares, 473 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['michelle', 'Psicóloga Michelle Ronzani', 'Saúde Emocional & Bem Estar', 'Terapia Cognitiva Comportamental', 'Abordagem que trabalha sentimentos, pensamentos e comportamentos, buscando o alívio de sintomas e a resolução de problemas. Consulte a profissional para valores e condições de atendimento.', '', '(32) 99149-3610', { locationNote: 'Local de atendimento a confirmar com a profissional.' }],
  ['tatiana', 'Psicóloga Tatiana Cabral', 'Saúde Emocional & Bem Estar', 'R$ 100,00 avulsa · R$ 300,00 / 4 sessões', 'Terapia Cognitiva Comportamental. A princípio, 1 sessão por semana, com duração de até 45 minutos.\nSessão avulsa: R$ 100,00. Pacote mensal: R$ 300,00 por 4 sessões, pago no início de cada mês, referente ao mês vigente.\nCRP: 04/43256. Atendimento somente com horário previamente marcado pelo WhatsApp (32) 98437-0997.', '', '(32) 98437-0997', { whatsapp: '5532984370997', locationNote: 'Local de atendimento a confirmar no agendamento.' }],
  ['rc-celulares', 'RC Celulares', 'Tecnologia', '5% a 10% em compras', '5% de desconto em compras até R$ 100,00 e 10% em compras a partir de R$ 100,00. Todas as formas de pagamento. Para compras exatamente de R$ 100,00, confirme a faixa aplicável com o parceiro.', 'Av. Gov. Valadares, 372 - Loja 01 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['cozinhart', 'Restaurante Cozinhart', 'Alimentação', '10% na sua refeição', '10% no prato feito, marmitex e refeição por quilo. Pagamento em dinheiro, Pix ou cartões.', 'Rua Américo Luz, 340 - Manoel Honório, Juiz de Fora - MG', '(32) 99184-2872'],
  ['mania', 'Restaurante Mania', 'Alimentação', '10% no dinheiro ou Pix', '10% de desconto no dinheiro ou Pix para consumo no local ou pedido de marmitex.', 'R. Eugênio Fontainha, 185 - Manoel Honório, Juiz de Fora - MG, 36051-000', '', { contactNote: 'Telefone informado: (32) 3291-98699. Confirme o número com o parceiro ou RH antes de ligar.' }],
  ['saramaleico', 'Restaurante Saramaleico', 'Alimentação e Lazer', '10% via Pix', '10% de desconto para pagamento via Pix em qualquer consumo. Delivery com entrega grátis até 2 km, mediante consulta.', 'R. Américo Lôbo, 1553 - Manoel Honório, Juiz de Fora - MG, 36045-065'],
  ['soberano', 'Restaurante Soberano', 'Alimentação e Lazer', '10% em consumo', '10% de desconto em consumo.', 'Av. Barão do Rio Branco, 487 - Manoel Honório, Juiz de Fora - MG, 36045-120'],
  ['saep', 'SAEP Autoescola', 'Autoescola', '10% à vista · 5% em aulas extras', 'À vista no dinheiro ou Pix: 10% de desconto. Preço à vista podendo ser dividido em 5x sem juros nos pacotes. Aulas extras com 5% de desconto.', 'Av. Gov. Valadares, 386 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['shopping-celular', 'Shopping do Celular', 'Tecnologia', '30% manutenção · 20% acessórios', '30% de desconto à vista em manutenções e peças em geral; 20% de desconto à vista em acessórios. Entrega grátis para toda a região.', 'Av. Gov. Valadares, 480 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
  ['soldati', 'Soldati Doceria', 'Alimentação e Lazer', '5% a 8% de desconto', '5% de desconto até R$ 50,00 e 8% de desconto acima de R$ 50,00.', "Maria D'Assumpcão Horta, 22 - Santa Luzia, Juiz de Fora - MG, 36087-110"],
  ['uniacademia', 'UniAcademia', 'Educação', '15% a 20% em educação', 'Parceria para Educação Básica, Graduação e Pós-Graduação. 15% de desconto para grupos de 1 a 10 beneficiários matriculados e 20% para grupos acima de 10 beneficiários matriculados.', 'R. Halfeld, 1.179 - Centro, Juiz de Fora - MG, 36016-000'],
  ['otica-futura', 'Ótica Futura', 'Saúde e Bem Estar', '10% à vista', '10% de desconto à vista em qualquer compra. Algumas armações por R$ 150,00.', 'Av. Gov. Valadares, 426 - Manoel Honório, Juiz de Fora - MG, 36045-000'],
];

export function maximumClubCatalog() {
  const partners = partnerOffers.map(([key, title, category, , description, address, phone = '', extra = {}]) => ({
    id: maximumClubId(`partner:${key}`), title, category, description, address, phone, ...extra,
  }));
  const benefits = internalBenefits.map(([key, title, category, offer, description, rules]) => ({
    id: maximumClubId(`benefit:${key}`), kind: 'benefit', title, category, offer, description, rules,
  }));
  benefits.push(...partnerOffers.map(([key, title, category, offer, rules]) => ({
    id: maximumClubId(`advantage:${key}`), partnerId: maximumClubId(`partner:${key}`),
    kind: 'advantage', title, category, offer, description: rules, rules,
  })));
  return importClubFields({ partners, benefits, events: [] });
}

export function normalizeClubTitle(title) {
  return String(title).normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').replace(/[^a-z\d]+/g, ' ').trim();
}

/** Reconcile an initial catalogue against existing IDs/titles without removing records. */
export function planMaximumClubSeed(existing, catalog = maximumClubCatalog()) {
  const actions = [];
  const partnerIds = new Map();
  const unavailablePartners = new Set();
  const titleKey = (collection, item) => `${collection}:${collection === 'benefits' ? `${item.kind || (item.partnerId ? 'advantage' : 'benefit')}:` : ''}${normalizeClubTitle(item.title)}`;
  const byId = new Map(existing.map(item => [item.id, item]));
  const byTitle = new Map();
  for (const item of existing) {
    const key = titleKey(item.collection, item);
    // Prefer a live row when old duplicates or tombstones exist.
    if (!byTitle.has(key) || byTitle.get(key).deletedAt && !item.deletedAt) byTitle.set(key, item);
  }
  for (const collection of ['partners', 'benefits']) {
    for (const seed of catalog[collection]) {
      let record = { ...seed };
      if (record.partnerId) {
        if (unavailablePartners.has(record.partnerId)) continue;
        record.partnerId = partnerIds.get(record.partnerId) || record.partnerId;
      }
      const found = byId.get(seed.id) || byTitle.get(titleKey(collection, record));
      if (found && found.collection !== collection) throw new Error('Maximum Club seed identifier belongs to another collection.');
      if (collection === 'partners') {
        partnerIds.set(seed.id, found?.id || seed.id);
        if (found?.deletedAt) unavailablePartners.add(seed.id);
      }
      if (found?.deletedAt) continue;
      if (found) {
        // Keep existing unpublished status, extra data, contacts not supplied by this seed,
        // and IDs used by favorites or linked records. Seed content is applied only once.
        record = { ...found, ...Object.fromEntries(Object.entries(record).filter(([, value]) => value !== '' && value != null)), id: found.id, active: found.active };
        delete record.collection;
        delete record.deletedAt;
        actions.push({ type: 'update', collection, record });
      } else actions.push({ type: 'insert', collection, record });
    }
  }
  return actions;
}
