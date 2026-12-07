// Apenas serviços operacionais são visíveis ao cliente.
// Notas fiscais continuam disponíveis exclusivamente na área Fiscal interna da Maximum.
export const CLIENT_MODULES = Object.freeze([
  { id: 'financeiro', label: 'Boletos e cobranças', icon: 'receipt', description: 'Consulte cobranças publicadas, vencimentos e boletos anexados pela Maximum.' },
  { id: 'documentos', label: 'Documentos', icon: 'file-earmark', description: 'Baixe documentos enviados pela Maximum ou envie arquivos ao escritório.' },
  { id: 'guias', label: 'Guias e impostos', icon: 'calculator', description: 'Acompanhe guias e tributos disponibilizados para pagamento.' },
  { id: 'cadastro', label: 'Minha empresa', icon: 'person-badge', description: 'Veja os dados cadastrais e contatos da sua empresa.' },
].map(module => Object.freeze(module)));
