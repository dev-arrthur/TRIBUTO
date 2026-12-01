import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { ApiError } from '../api/validation.mjs';
import { canPerformDossier } from '../platform/policy.mjs';
import { directoryPermissions } from './directory-admin.mjs';
import { clientGroupNames } from './profile-fields.mjs';
import { assertVisibilityMember, visibleIdentity } from './visibility.mjs';
import { parseS3dCsv, S3D_COLUMNS } from './s3d-csv.mjs';

export const s3dSchema = `CREATE TABLE IF NOT EXISTS platform_client_s3d_source (
  client_id CHAR(36) PRIMARY KEY, source_code VARCHAR(24) NOT NULL UNIQUE,
  fields_json LONGTEXT NOT NULL, fee_value VARCHAR(180) NULL, updated_at DATETIME(3) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
const parse = (value, fallback) => value ? (typeof value === 'string' ? JSON.parse(value) : value) : fallback;
const present = value => value != null && value !== '' && (!Array.isArray(value) || value.length > 0);
const marks = values => values.map(() => '?').join(',');
const sourceSchemaFields = new Set(S3D_COLUMNS.filter(name => name !== 'Honorários'));
const missing = () => new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
const profileColumns = `p.id AS profile_id,p.client_type,p.document_number,p.nickname,p.trade_name,p.legal_name,
  p.state_code,p.detail_json,p.active AS profile_active,p.created_at AS profile_created_at`;

async function currentRecords(db, entries, lock) {
  const docs = entries.map(entry => entry.data.document);
  if (!docs.length) return {byDoc:new Map(),byCode:new Map(),manualCodes:new Map()};
  const lockRows = lock ? ' FOR UPDATE' : '';
  const [companies] = await db.execute(`SELECT c.id,c.name,c.active,c.created_at,c.cnpj AS doc,${profileColumns},
    l.modules_json AS legacy_modules FROM platform_companies c LEFT JOIN platform_client_profiles p ON p.fiscal_cnpj=c.cnpj
    LEFT JOIN platform_client_legacy_modules l ON l.client_id=c.id
    WHERE c.cnpj IN (${marks(docs)}) ORDER BY c.cnpj${lockRows}`,docs);
  const [profiles] = await db.execute(`SELECT p.id,p.document_number AS doc,p.active,p.created_at,${profileColumns}
    FROM platform_client_profiles p WHERE p.fiscal_cnpj IS NULL AND p.document_number IN (${marks(docs)})
    ORDER BY p.document_number${lockRows}`,docs);
  const byDoc = new Map([...companies,...profiles].map(row => [row.doc,row]));
  const ids = [...byDoc.values()].map(row => row.id);
  const codes = entries.map(entry => entry.data.extra.code);
  // Directory codes on profiles can predate the first S3D import. Never use a code alone to link identities.
  const manualCode = "UPPER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(detail_json,'$.code'))))";
  const [manual] = await db.execute(`SELECT document_number, ${manualCode} AS manual_code FROM platform_client_profiles
    WHERE ${manualCode} IN (${marks(codes)})`,codes.map(code => code.toUpperCase()));
  const manualCodes = new Map();
  for (const row of manual) {
    if (!manualCodes.has(row.manual_code)) manualCodes.set(row.manual_code,new Set());
    manualCodes.get(row.manual_code).add(row.document_number);
  }
  const [sources] = await db.execute(`SELECT client_id,source_code,fields_json,fee_value FROM platform_client_s3d_source
    WHERE source_code IN (${marks(codes)})${ids.length ? ' OR client_id IN ('+marks(ids)+')' : ''} ORDER BY client_id${lockRows}`,[...codes,...ids]);
  const byId = new Map(sources.map(source=>[source.client_id,source]));
  for (const record of byDoc.values()) record.source = byId.get(record.id);
  return {byDoc, manualCodes, byCode:new Map(sources.map(source => [source.source_code,source.client_id]))};
}

export function mergeS3dRecord(data, current, allowFee) {
  const before = parse(current?.detail_json, {});
  const details = {...before};
  if (!current?.profile_id && current?.legacy_modules) details.modules = parse(current.legacy_modules, []);
  for (const [name,value] of Object.entries(data.extra)) {
    if (name !== 'groupNames' && !present(details[name]) && present(value)) details[name] = value;
  }
  const groupNames = clientGroupNames([before.groupName,...(before.groupNames || []),...(data.extra.groupNames || [])]);
  if (groupNames.length) { details.groupNames = groupNames; details.groupName = groupNames[0]; }
  details.s3dImported = true;
  const existingFields = parse(current?.source?.fields_json,{});
  const fields = {...existingFields};
  for (const [key,value] of Object.entries(data.fields)) {
    if (sourceSchemaFields.has(key) && (value || !Object.hasOwn(fields,key))) fields[key] = value;
  }
  const fee = allowFee && data.fees ? data.fees : current?.source?.fee_value ?? null;
  // Linked companies created before the profile wizard retain their registered name and module selections.
  const values = {
    nickname:current?.nickname || data.nickname, tradeName:current?.trade_name || data.tradeName,
    legalName:current?.legal_name || current?.name || data.legalName, state:current?.state_code || data.state || '',
  };
  const profileChanged = !current?.profile_id || values.nickname !== current.nickname || values.tradeName !== current.trade_name
    || values.legalName !== current.legal_name || values.state !== current.state_code || !isDeepStrictEqual(details,before);
  const sourceChanged = !current?.source || !isDeepStrictEqual(fields,existingFields) || fee !== current.source.fee_value;
  return {details, fields, fee, values, profileChanged, sourceChanged,
    outcome:!current ? 'created' : (profileChanged || sourceChanged ? 'updated' : 'unchanged')};
}

async function writeRecord(db, data, current, merged, now) {
  const id = current?.id || randomUUID();
  const active = current ? Number(current.active) : Number(data.active);
  const cnpj = data.type === 'pj' && /^\d{14}$/.test(data.document) ? data.document : null;
  if (!current && cnpj) {
    await db.execute('INSERT INTO platform_companies (id,cnpj,name,active,created_at) VALUES (?,?,?,?,?)',
      [id,cnpj,merged.values.legalName,active,now]);
  }
  if (merged.profileChanged) {
    const {nickname,tradeName,legalName,state} = merged.values;
    const details = JSON.stringify(merged.details);
    if (!current?.profile_id) {
      await db.execute(`INSERT INTO platform_client_profiles
        (id,client_type,document_number,fiscal_cnpj,nickname,trade_name,legal_name,state_code,detail_json,active,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,[id,data.type,data.document,cnpj,nickname,tradeName,legalName,state,details,active,current?.created_at || now,now]);
    } else {
      await db.execute(`UPDATE platform_client_profiles SET nickname=?,trade_name=?,legal_name=?,state_code=?,detail_json=?,updated_at=?
        WHERE id=?`,[nickname,tradeName,legalName,state,details,now,current.profile_id]);
    }
  }
  if (merged.sourceChanged) {
    if (current?.source) {
      await db.execute('UPDATE platform_client_s3d_source SET fields_json=?,fee_value=?,updated_at=? WHERE client_id=?',
        [JSON.stringify(merged.fields),merged.fee,now,id]);
    } else {
      await db.execute('INSERT INTO platform_client_s3d_source (client_id,source_code,fields_json,fee_value,updated_at) VALUES (?,?,?,?,?)',
        [id,data.extra.code,JSON.stringify(merged.fields),merged.fee,now]);
    }
  }
}

export async function importS3d(clients, user, input) {
  const {csv,mode,offset=0,limit=25} = input || {};
  if (!['preview','apply'].includes(mode) || !Number.isSafeInteger(offset) || offset<0 ||
      !Number.isSafeInteger(limit) || limit<1 || limit>50) throw new ApiError(400,'S3D_RANGE','Confira o modo e o intervalo da importação.');
  const all = parseS3dCsv(csv);
  if (offset>all.length || (mode === 'preview' && offset !== 0)) throw new ApiError(400,'S3D_RANGE','Posição de importação inválida.');
  const total = all.length;
  const range = mode==='preview' ? all : all.slice(offset,offset+limit);
  const groups = new Set(all.filter(x => x.data && !x.issue && visibleIdentity(user,x.data.document)).flatMap(x => x.data.extra.groupNames || []));
  const allowFee = canPerformDossier(user,'dossierFees');
  const canCreateInactive = directoryPermissions(user).delete;
  const base = {mode,total,processed:range.length,offset,nextOffset:offset+range.length<total ? offset+range.length : null,
    created:0,updated:0,unchanged:0,skipped:0,groups:groups.size,columns:S3D_COLUMNS.length,issues:[]};
  async function process(db, chunk, result, writing) {
    const records = await currentRecords(db,chunk.filter(entry=>entry.data && !entry.issue && visibleIdentity(user,entry.data.document)),writing);
    for (const {row,data,issue} of chunk) {
      let problem = issue;
      const current = records.byDoc.get(data?.document);
      if (!problem && (!visibleIdentity(user,data.document) || (current && !visibleIdentity(user,current.id)))) {
        problem = {code:'S3D_UNAVAILABLE',message:'Cadastro indisponível para esta conta.'};
      }
      if (!problem && current && writing) {
        try { await assertVisibilityMember(db,current.id,user._id); }
        catch (error) {
          if (!(error instanceof ApiError) || error.status !== 404) throw error;
          problem = {code:'S3D_UNAVAILABLE',message:'Cadastro indisponível para esta conta.'};
        }
      }
      if (!problem && !current && !data.active && !canCreateInactive) {
        problem = {code:'S3D_INACTIVE_DENIED',message:'Sua conta não pode criar cadastros inativos.'};
      }
      if (!problem && ((records.byCode.has(data.extra.code) && records.byCode.get(data.extra.code)!==current?.id)
          || (current?.source && current.source.source_code!==data.extra.code))) {
        problem = {code:'S3D_ID_CONFLICT',message:'Código S3D e documento já possuem outro vínculo. Confira as identidades.'};
      }
      if (!problem && !present(parse(current?.detail_json,{}).code)) {
        const manualOwners = records.manualCodes.get(data.extra.code.toUpperCase());
        if (manualOwners && (manualOwners.size > 1 || !manualOwners.has(data.document))) {
          problem = {code:'S3D_ID_CONFLICT',message:'O código já consta em outro documento da carteira. Confira esta linha.'};
        }
      }
      if (problem) { result.skipped++; result.issues.push({row,...problem}); continue; }
      if (data.fees && data.fees.length>180) {
        result.skipped++; result.issues.push({row,code:'S3D_FEE',message:'Confira o formato do campo Honorários.'}); continue;
      }
      const merged = mergeS3dRecord(data,current,allowFee);
      if (merged.outcome!=='unchanged' && writing) await writeRecord(db,data,current,merged,new Date());
      result[merged.outcome]++;
    }
  }
  if (mode==='preview') {
    for (let index=0;index<range.length;index+=250) await process(clients.pool,range.slice(index,index+250),base,false);
    return base;
  }
  // Each acknowledged chunk commits its source, profiles, and audit together. Replaying any chunk is safe.
  for (let attempt=0;;attempt++) {
    try {
      return await clients.platformStore.transaction(async db => {
        const result={...base,issues:[]};
        await process(db,range,result,true);
        if (result.created || result.updated) await clients.platformStore.insertAudit(db,'client.s3d.import',user._id,'client-directory',
          {offset,processed:range.length,created:result.created,updated:result.updated,skipped:result.skipped});
        return result;
      });
    } catch (error) {
      if (!['ER_DUP_ENTRY','ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) throw error;
      if (attempt>=2) throw new ApiError(409,'S3D_RETRY','A carteira foi alterada durante a importação. Repita este lote.');
    }
  }
}

export async function s3dSource(clients,user,id) {
  if (!visibleIdentity(user,id)) throw missing();
  return clients.platformStore.transaction(async db => {
    const client = await clients.find(db,id,true,true);
    if (!client || !visibleIdentity(user,client.document)) throw missing();
    await assertVisibilityMember(db,id,user._id);
    const [[source]] = await db.execute('SELECT fields_json,fee_value FROM platform_client_s3d_source WHERE client_id=?',[id]);
    const fields = parse(source?.fields_json,{});
    if (source && canPerformDossier(user,'dossierFeesRead') && present(source.fee_value)) fields['Honorários'] = source.fee_value;
    return {fields};
  });
}
