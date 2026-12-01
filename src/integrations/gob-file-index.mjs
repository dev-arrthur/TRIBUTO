import { ApiError } from '../api/validation.mjs';
import { gobCatalog } from './gob-catalog.mjs';
import { cleanGobAttachmentRefs, gobAllowsAttachments, gobAttachmentVersion, gobSafeId } from './gob-attachments.mjs';

const panels = gobCatalog.filter(panel => panel.supported && gobAllowsAttachments(panel.entity));
const entities = [...new Set(panels.map(panel => panel.entity))];
const markers = entities.map(() => '?').join(',');
// A catalog may expose only certain obligations of an entity. Do not count an
// entry if its source relationship has no panel that can open it.
const restrictedFamilies = entities.filter(entity => !panels.some(panel => panel.entity === entity && panel.obligation == null))
  .map(entity => ({entity, obligations:panels.filter(panel => panel.entity === entity).map(panel => String(panel.obligation))}));
const obligationArgs = restrictedFamilies.flatMap(({entity, obligations}) => [entity, ...obligations]);
const validObligation = alias => restrictedFamilies.map(({obligations}) =>
  ` AND (${alias}.entity_name<>? OR ${alias}.obligation_id IN (${obligations.map(() => '?').join(',')}))`).join('');
const currentAccount = alias => `NOT EXISTS (SELECT 1 FROM platform_gob_collections q
  WHERE q.client_id=${alias}.client_id AND q.document=${alias}.document
    AND q.account_id IS NOT NULL AND q.account_id<>${alias}.account_id)`;
const snapshotRecords = `platform_gob_snapshots s JOIN platform_gob_records r
  ON r.client_id=s.client_id AND r.document=s.document AND r.account_id=s.account_id
    AND r.entity_name=s.entity_name AND r.generation=s.generation`;
const validSnapshot = `s.client_id=? AND s.document=? AND s.generation IS NOT NULL
  AND s.account_id IS NOT NULL AND s.entity_name IN (${markers}) AND ${currentAccount('s')}`;

function panelFor(entity, obligation) {
  const family = panels.filter(panel => panel.entity === entity);
  return family.find(panel => panel.obligation != null && String(panel.obligation) === String(obligation)) ||
    family.find(panel => panel.obligation == null);
}

function timestamp(value) {
  if (value instanceof Date) return value.toISOString();
  if (!value) return null;
  const parsed = Date.parse(String(value).replace(' ', 'T').replace(/Z?$/, 'Z'));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

// Project only file identifiers and names from the active generation. Old pages,
// other companies and credentials never enter this document index. File bodies
// are read by the separately authorized record/attachment route.
const fileRows = `WITH refs AS (
  SELECT r.account_id,r.entity_name,r.record_id,r.obligation_id,a.file_id,
    COALESCE(f.file_name,a.file_name) AS file_name,COALESCE(f.saved_at,s.queried_at) AS seen_at
  FROM ${snapshotRecords}
  JOIN JSON_TABLE(r.record_json,'$.attachments[*]' COLUMNS (
    file_id VARCHAR(128) PATH '$.id',file_name VARCHAR(255) PATH '$.name'
  )) a ON TRUE
  LEFT JOIN platform_gob_files f ON f.client_id=r.client_id AND f.document=r.document
    AND f.account_id=r.account_id AND f.file_id=a.file_id
  WHERE ${validSnapshot}${validObligation('r')} AND a.file_id IS NOT NULL AND a.file_name IS NOT NULL
  UNION ALL
  SELECT f.account_id,l.entity_name,l.record_id,l.obligation_id,f.file_id,f.file_name,f.saved_at AS seen_at
  FROM platform_gob_files f JOIN platform_gob_file_records l ON l.file_key=f.id
  WHERE f.client_id=? AND f.document=? AND l.entity_name IN (${markers}) AND ${currentAccount('f')}${validObligation('l')}
    AND NOT EXISTS (SELECT 1 FROM platform_gob_snapshots s
      WHERE s.client_id=f.client_id AND s.document=f.document AND s.entity_name=l.entity_name AND s.generation IS NOT NULL)
), ranked AS (
  SELECT refs.*, ROW_NUMBER() OVER (PARTITION BY account_id,file_id
    ORDER BY entity_name,record_id,obligation_id) AS preferred FROM refs
)`;

export async function readGobFileIndex(platform, client, { page = 1, limit = 25 } = {}) {
  const document = client?.document || client?.cnpj || '';
  if (!client?.id || client.active === false || !/^\d{11}(?:\d{3})?$/.test(document)) {
    throw new ApiError(404, 'NOT_FOUND', 'Empresa não encontrada.');
  }
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, 'INVALID_GOB_FILTER', 'Paginação inválida.');
  }
  const filter = [client.id, document, ...entities];
  const args = [...filter, ...obligationArgs, ...filter, ...obligationArgs];
  return platform.transaction(async connection => {
    const [[progress]] = await connection.execute(`SELECT COUNT(*) AS sections,MAX(s.queried_at) AS queried_at,
      MAX(CASE WHEN s.last_error_code IS NULL THEN 0 ELSE 1 END) AS has_error
      FROM platform_gob_snapshots s WHERE ${validSnapshot}`, filter);
    const [[old]] = await connection.execute(`SELECT EXISTS(SELECT 1 FROM ${snapshotRecords} WHERE ${validSnapshot}
      AND (COALESCE(JSON_UNQUOTE(JSON_EXTRACT(r.record_json,'$.attachmentsChecked')),'false')<>'true'
        OR (COALESCE(JSON_LENGTH(r.record_json,'$.attachments'),0)=0
          AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(r.record_json,'$.attachmentVersion')),'')<>?))) AS unchecked`,
    [...filter, String(gobAttachmentVersion)]);
    const [[count]] = await connection.execute(fileRows + ' SELECT COUNT(*) AS total,MAX(seen_at) AS latest FROM ranked WHERE preferred=1', args);
    const total = Number(count.total);
    const [rows] = total > (page-1)*limit ? await connection.execute(fileRows +
      ' SELECT * FROM ranked WHERE preferred=1 ORDER BY account_id,file_id LIMIT ? OFFSET ?',
      [...args, limit, (page-1)*limit]) : [[]];
    const files = [];
    for (const row of rows) {
      const panel = panelFor(row.entity_name, row.obligation_id);
      const [ref] = cleanGobAttachmentRefs([{id:row.file_id, name:row.file_name}]);
      if (!panel || !ref || typeof row.record_id !== 'string' || !gobSafeId.test(row.record_id)) {
        continue;
      }
      files.push({...ref, entity:panel.entity, label:panel.label, panelId:panel.id, recordId:row.record_id});
    }
    const sections = Number(progress.sections);
    const latest = [timestamp(progress.queried_at), timestamp(count.latest)].filter(Boolean).sort().at(-1) || null;
    return {files, pagination:{page,limit,total,hasMore:page*limit<total}, queriedAt:latest,
      status:total ? 'available' : sections ? 'empty' : 'pending',
      needsRefresh: sections < entities.length || Boolean(Number(old.unchecked)) || Boolean(Number(progress.has_error))};
  });
}
