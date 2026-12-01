import { ApiError } from '../api/validation.mjs';
import { validCpf, validCnpj } from '../platform/brazilian-documents.mjs';
import { CLIENT_REGIMES, formatCaepf, validCaepf } from '../../web/client-registration.js';
import { clientFields } from './profile-fields.mjs';

export const S3D_COLUMNS = [
  'Razão social', 'ID', 'CNPJ', 'Fone', 'Regime', 'Nome fantasia', 'NIRE', 'Insc. Municipal', 'Dt.Insc. Municipal',
  'Endereço', 'Número', 'Complemento', 'CEP', 'Bairro', 'Cidade', 'UF', 'Cadastro', 'Data de abertura', 'Cli. desde',
  'Cli. até', 'Ativa?', 'Motivo de cancelamento', 'Honorários', 'Website da empresa', 'Apelido e-contínuo', 'Grupo de Empresas',
  'Inscrições Estaduais', 'Empresa Isenta', 'Outros identificadores', 'Comentários e anotações gerais', 'Tags', 'CONTÁBIL',
  'GESTÃO - CONTÁBIL', 'OPERACIONAL - CONTÁBIL 01', 'OPERACIONAL - CONTÁBIL 02', 'DIRETORIA', 'FISCAL', 'GESTÃO - FISCAL',
  'OPERACIONAL - FISCAL', 'PESSOAL', 'GESTÃO - PESSOAL', 'OPERACIONAL - PESSOAL', 'PROGRAMAÇÃO', 'GESTÃO - PROGRAMAÇÃO',
  'OPERACIONAL - PROGRAMAÇÃO', 'SOCIETÁRIO', 'GESTÃO - SOCIETÁRIO', 'OPERACIONAL - SOCIETÁRIO', 'SUCESSO DO CLIENTE',
  'GESTÃO - CS', 'OPERACIONAL - CS',
];
export const S3D_MAX_BYTES = 5 * 1024 * 1024;
const key = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const columnNames = new Map(S3D_COLUMNS.map(name => [key(name), name]));
const regimes = new Map([...CLIENT_REGIMES].map(([id, label]) => [key(label), id]));
const fail = message => { throw new ApiError(400, 'INVALID_S3D_CSV', message); };

function csvRows(csv) {
  if (typeof csv !== 'string' || !csv.trim()) fail('Selecione o arquivo CSV de empresas S3D.');
  if (Buffer.byteLength(csv) > S3D_MAX_BYTES) throw new ApiError(413, 'S3D_TOO_LARGE', 'Selecione um CSV de até 5 MB.');
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/u.test(csv)) fail('Confira a codificação do CSV.');
  const source = csv.replace(/^\ufeff/, '');
  const delim = source.split(/[\r\n]/,1)[0].includes(';') ? ';' : ',';
  const rows = [];
  let cells = [], value = '', quoted = false, closed = false, line = 1, start = 1;
  function endCell() {
    cells.push(value.trim());
    if (cells.length > S3D_COLUMNS.length) fail(`Confira as colunas da linha ${start}.`);
    value = ''; closed = false;
  }
  function endRow() {
    endCell();
    if (cells.some(Boolean)) rows.push({row:start, cells});
    if (rows.length > 10001) fail('O arquivo aceita até 10 mil empresas.');
    cells = [];
  }
  for (let i=0; i<source.length; i++) {
    const c = source[i];
    if (c === '\r' || c === '\n') {
      if (c === '\r' && source[i+1] === '\n') i++;
      line++;
      if (quoted) value += '\n';
      else { endRow(); start = line; }
    } else if (quoted && c === '"') {
      if (source[i+1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (!quoted && c === delim) endCell();
    else if (!quoted && c === '"' && !value && !closed) quoted = true;
    else if (!quoted && (c === '"' || (closed && !/\s/u.test(c)))) fail(`Aspas inválidas na linha ${line}.`);
    else value += c;
  }
  if (quoted) fail(`Aspas abertas na linha ${start}.`);
  endRow();
  return rows;
}

function identity(raw) {
  const clean = raw.toUpperCase().replace(/[.\-/\s]/g, '');
  if (/^\d{3}\.\d{3}\.\d{3}\/\d{3}-\d{2}$/.test(raw)) {
    if (validCaepf(clean)) return {type:'caepf',document:formatCaepf(clean)};
  } else {
    if (validCpf(clean)) return {type:'pf',document:clean};
    if (validCnpj(clean)) return {type:'pj',document:clean};
  }
  throw new ApiError(400, 'S3D_DOCUMENT', 'Confira o CPF, CNPJ ou CAEPF e seus dígitos verificadores.');
}

function parseRecord(source) {
  const {document, type} = identity(source.CNPJ);
  const code = source.ID;
  const legalName = source['Razão social'];
  const tradeName = source['Nome fantasia'];
  const nickname = source['Apelido e-contínuo'] || tradeName || legalName;
  if (!code || !legalName || code.length > 24 || legalName.length > 160 || tradeName.length > 160 || nickname.length > 120) {
    throw new ApiError(400, 'S3D_IDENTITY', 'Confira código, razão social, fantasia e apelido nesta linha.');
  }
  const status = key(source['Ativa?']);
  if (!['ativa','inativa'].includes(status)) throw new ApiError(400, 'S3D_STATUS', 'Informe Ativa ou Inativa.');
  const details = {code};
  const textFields = {street:'Endereço',streetNumber:'Número',complement:'Complemento',district:'Bairro',city:'Cidade',nire:'NIRE',
    website:'Website da empresa',state:'UF'};
  for (const [id,field] of Object.entries(textFields)) {
    if (source[field]) Object.assign(details,clientFields({[id]:source[field]}, {partial:true}));
  }
  if (source.CEP) {
    const postalCode = source.CEP.replace(/[.\s-]/g,'');
    if (/^\d{8}$/.test(postalCode)) details.postalCode = postalCode;
  }
  if (source.Fone) {
    const phones = source.Fone.split(/[;|]/).map(value => value.replace(/[().\s-]/g,'')).filter(value => /^\+?\d{8,15}$/.test(value));
    if (phones.length) details.phones = [...new Set(phones)].slice(0,8);
  }
  const regime = regimes.get(key(source.Regime));
  if (regime) details.taxRegime = regime;
  const exempt = key(source['Empresa Isenta']);
  if (['sim','nao'].includes(exempt)) details.registrationExempt = exempt === 'sim';
  if (source['Grupo de Empresas']) details.groupNames = clientFields({groupNames:[source['Grupo de Empresas']]}, {partial:true}).groupNames;
  const regs = [
    ['municipalRegistrations','Insc. Municipal',{municipality:source.Cidade || null}],
    ['stateRegistrations','Inscrições Estaduais',{state:details.state || null}],
  ];
  for (const [id,field,region] of regs) {
    if (source[field]) {
      const values = source[field].split(/[;|]/).map(number => ({number:number.trim(),...region})).filter(v=>v.number);
      try { Object.assign(details, clientFields({[id]:values}, {partial:true})); }
      catch (error) { if (!(error instanceof ApiError)) throw error; } // Nonstandard source formats remain visible in the source view.
    }
  }
  const {state = null, ...extra} = details;
  const fields = {...source};
  const fees = fields['Honorários'];
  delete fields['Honorários'];
  return {document,type,nickname,tradeName:tradeName || null,legalName,state,active:status === 'ativa',extra,fields,
    fees:fees && !/^\*+$/.test(fees) ? fees : null};
}

export function parseS3dCsv(csv) {
  const [head, ...rows] = csvRows(csv);
  const columns = head?.cells.map(name => columnNames.get(key(name))) || [];
  if (columns.length !== S3D_COLUMNS.length || columns.includes(undefined) || new Set(columns).size !== columns.length) {
    fail('Use o relatório Empresas S3D com as 51 colunas do cadastro.');
  }
  if (!rows.length) fail('O arquivo não contém cadastros.');
  const seenCodes = new Map(), seenDocs = new Map();
  const records = rows.map(({row,cells}) => {
    try {
      if (cells.length !== columns.length) fail('A quantidade de campos difere do cabeçalho.');
      const data = parseRecord(Object.fromEntries(columns.map((name,i) => [name,cells[i]])));
      const entry = {row,data};
      for (const [index,id] of [[seenDocs,data.document],[seenCodes,data.extra.code]]) {
        if (index.has(id)) {
          const issue = {code:'S3D_DUPLICATE',message:'Código ou documento repetido no arquivo. Confira ambas as linhas.'};
          index.get(id).issue = issue;
          entry.issue = issue;
        } else index.set(id,entry);
      }
      return entry;
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      return {row,issue:{code:error.code,message:error.message}};
    }
  });
  return records;
}
