import mysql from 'mysql2/promise';
import { sha256, ApiError } from './validation.mjs';
import { lockAgentAssignment } from './agent-scope.mjs';
import { CTE_PARTIES } from './cte-parties.mjs';
import { TRANSPORT_SCHEMA } from './mysql-schema.mjs';

export function metadata(doc) {
  // Eventos podem chegar sem a NFS-e correspondente. Somente um registro de
  // emissão possui os campos necessários para transformar um placeholder em
  // nota consultável e incluí-lo nos totais.
  const issued = doc.eventType === 'issued';
  return {
    nsu: String(doc.nsu),
    documentKey: doc.documentKey,
    number: issued ? doc.number ?? null : null,
    issuedAt: issued && doc.issuedAt ? new Date(doc.issuedAt).toISOString() : null,
    competence: issued ? doc.competence ?? null : null,
    providerCnpj: issued ? doc.providerCnpj ?? null : null,
    recipientCnpj: issued ? doc.recipientCnpj ?? null : null,
    amountCents: issued && doc.amountCents != null ? String(doc.amountCents) : null,
    status: doc.status ?? null,
    municipalityCode: issued ? doc.municipalityCode ?? null : null,
    eventType: doc.eventType ?? null,
    // Keep the digest of existing receipts identical during outbox replays.
    ...(issued && doc.intermediaryCnpj ? { intermediaryCnpj: doc.intermediaryCnpj } : {}),
    ...(doc.eventType === 'unverified' ? { reviewReason: doc.reviewReason, reviewHash: doc.reviewHash } : {})
  };
}

function digest(data) { return sha256(Buffer.from(JSON.stringify(data))); }

function byNsu(documents) {
  return [...documents].sort((a, b) => {
    const left = BigInt(a.nsu);
    const right = BigInt(b.nsu);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

export function batchDigest(batch) {
  return digest({
    companyCnpj: batch.companyCnpj,
    source: batch.source,
    firstNsu: String(batch.firstNsu),
    lastNsu: String(batch.lastNsu),
    documents: byNsu(batch.documents).map(metadata)
  });
}

// Called inside the same transaction as the receipt. A certificate removal or
// company deactivation racing an outbound GET takes effect before its commit.
async function verifyAdnOwner(connection, cnpj, clientId) {
  const [owners] = await connection.execute(`SELECT c.id FROM platform_companies c
    JOIN platform_client_certificates cert ON cert.client_id=c.id
    LEFT JOIN platform_client_profiles qp ON qp.fiscal_cnpj=c.cnpj
    WHERE c.cnpj=? AND c.active=1 AND cert.expires_at>UTC_TIMESTAMP(3)
      AND COALESCE(JSON_UNQUOTE(JSON_EXTRACT(qp.detail_json,'$.notesProvider')),'legacy')<>'questor' FOR UPDATE`, [cnpj]);
  if (clientId && owners[0]?.id !== clientId) {
    throw new ApiError(409, 'ADN_OWNER_CHANGED', 'Empresa ou certificado indisponível para a coleta central.');
  }
  if (!clientId && owners.length) {
    throw new ApiError(409, 'ADN_CENTRALLY_MANAGED', 'A coleta de NFS-e desta empresa está atribuída ao servidor TRIBUTO.');
  }
}

// A mesma chave fiscal pode reaparecer em NSUs de eventos; o cadastro da nota
// permanece único por empresa, enquanto cada NSU fica no histórico.
export class MySqlStore {
  constructor(pool) { this.pool = pool; }

  static async connect(config) {
    const pool = mysql.createPool({
      ...config,
      connectionLimit: 8,
      waitForConnections: true,
      queueLimit: 100,
      timezone: 'Z',
      dateStrings: true,
      supportBigNumbers: true,
      bigNumberStrings: true,
      multipleStatements: false
    });
    try {
      const store = new MySqlStore(pool);
      await pool.query('SELECT 1');
      for (const statement of TRANSPORT_SCHEMA) await pool.query(statement);
      const partyColumns = [
        ['intermediary_cnpj', 'VARCHAR(14)'], ...CTE_PARTIES.map(({ column }) => [column, 'CHAR(14)']),
      ];
      const [columns] = await pool.query('SHOW COLUMNS FROM documents');
      for (const [column, type] of partyColumns) {
        if (columns.some(row => row.Field === column)) continue;
        try { await pool.query(`ALTER TABLE documents ADD COLUMN ${column} ${type} CHARACTER SET ascii COLLATE ascii_bin NULL`); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
      }
      const [eventColumns] = await pool.query("SHOW COLUMNS FROM document_events WHERE Field IN ('review_reason','review_sha256')");
      for (const [name, type] of [['review_reason','VARCHAR(220)'], ['review_sha256','CHAR(64) CHARACTER SET ascii COLLATE ascii_bin']]) {
        if (eventColumns.some(column => column.Field === name)) continue;
        try { await pool.query(`ALTER TABLE document_events ADD COLUMN ${name} ${type} NULL`); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
      }
      return store;
    } catch (error) {
      await pool.end();
      throw error;
    }
  }

  async close() { await this.pool.end(); }

  async getCheckpoint(companyCnpj, source) {
    const [rows] = await this.pool.execute('SELECT last_nsu FROM checkpoints WHERE company_cnpj = ? AND source = ?', [companyCnpj, source]);
    return rows[0]?.last_nsu ?? null;
  }

  async recordHeartbeat(agentId, heartbeat) {
    await this.pool.execute(`INSERT INTO agents_health (agent_id, hostname, version, queued_batches, server_time)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE hostname = VALUES(hostname), version = VALUES(version),
        queued_batches = VALUES(queued_batches), server_time = VALUES(server_time)`,
    [agentId, heartbeat.hostname, heartbeat.version, heartbeat.queuedBatches, new Date()]);
  }

  async confirmAdnEmpty(companyCnpj, clientId, nsu) {
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await verifyAdnOwner(connection, companyCnpj, clientId);
      await connection.execute(`INSERT INTO checkpoints (company_cnpj,source,last_nsu,updated_at)
        VALUES (?,'ADN',0,UTC_TIMESTAMP(3)) ON DUPLICATE KEY UPDATE last_nsu=last_nsu`, [companyCnpj]);
      const [rows] = await connection.execute("SELECT last_nsu FROM checkpoints WHERE company_cnpj=? AND source='ADN' FOR UPDATE", [companyCnpj]);
      if (String(rows[0].last_nsu) !== nsu) throw new ApiError(409, 'NSU_OUT_OF_SEQUENCE', 'O cursor ADN mudou durante a consulta.');
      await connection.execute("UPDATE checkpoints SET updated_at=UTC_TIMESTAMP(3) WHERE company_cnpj=? AND source='ADN'", [companyCnpj]);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally { connection.release(); }
  }

  async commitBatch(agentId, batch, startNsu, { adnClientId = null, requireRegisteredAgent = false } = {}) {
    const stream = adnClientId ? 'ADN' : batch.source;
    const id = adnClientId ? `${agentId}:ADN:${batch.batchId}` : `${agentId}:${batch.batchId}`;
    const batchHash = batchDigest(batch);
    const hasReceipt = async db => {
      const [[receipt]] = await db.execute('SELECT digest FROM batches WHERE id = ?', [id]);
      if (receipt && receipt.digest !== batchHash) throw new ApiError(409, 'BATCH_CONFLICT', 'batchId reutilizado com conteúdo diferente');
      return Boolean(receipt);
    };
    if (!requireRegisteredAgent && await hasReceipt(this.pool)) return { existed: true };

    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const client = await this.clientStore?.find(connection, batch.companyCnpj, false, true);
      let initialNsu = startNsu;
      if (requireRegisteredAgent) {
        const assignment = await lockAgentAssignment(connection, agentId, batch.companyCnpj, batch.source);
        initialNsu = assignment.startNsu ?? startNsu;
        if (await hasReceipt(connection)) {
          await connection.commit();
          return { existed: true };
        }
      }
      if (this.clientStore && (!client || client.active === false || client.notesProvider === 'questor')) {
        throw new ApiError(409, 'NOTES_PROVIDER_CHANGED', 'A coleta anterior está pausada para esta empresa. O lote permanece na origem.');
      }
      if (batch.source === 'NFSE' && (adnClientId || this.centralAdnEnabled)) {
        await verifyAdnOwner(connection, batch.companyCnpj, adnClientId);
      }
      // A chave de checkpoint também serve como trava por CNPJ e fonte. Assim,
      // agentes concorrentes não conseguem confirmar lacunas ou o mesmo NSU.
      await connection.execute(`INSERT INTO checkpoints (company_cnpj, source, last_nsu, updated_at)
        VALUES (?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE last_nsu = last_nsu`,
      [batch.companyCnpj, stream, initialNsu, new Date()]);
      const [checkpoints] = await connection.execute('SELECT last_nsu FROM checkpoints WHERE company_cnpj = ? AND source = ? FOR UPDATE', [batch.companyCnpj, stream]);
      const [existing] = await connection.execute('SELECT digest FROM batches WHERE id = ? FOR UPDATE', [id]);
      if (existing.length) {
        if (existing[0].digest !== batchHash) throw new ApiError(409, 'BATCH_CONFLICT', 'batchId reutilizado com conteúdo diferente');
        await connection.commit();
        return { existed: true };
      }
      const expectedNsu = BigInt(checkpoints[0].last_nsu) + 1n;
      if (BigInt(batch.firstNsu) !== expectedNsu) throw new ApiError(409, 'NSU_OUT_OF_SEQUENCE', `Próximo NSU esperado: ${expectedNsu}`);
      const receivedAt = new Date();
      await connection.execute(`INSERT INTO batches
        (id, agent_id, company_cnpj, source, first_nsu, last_nsu, digest, document_count, received_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, agentId, batch.companyCnpj, stream, batch.firstNsu, batch.lastNsu, batchHash, batch.documents.length, receivedAt]);

      for (const entry of byNsu(batch.documents)) {
        const doc = metadata(entry);
        const documentId = `${batch.companyCnpj}:${batch.source}:${doc.documentKey}`;
        const eventId = `${batch.companyCnpj}:${stream}:${doc.nsu}`;
        const hash = digest(doc);
        const issuedAt = doc.issuedAt ? new Date(doc.issuedAt) : null;
        await connection.execute(`INSERT INTO documents
          (id, company_cnpj, source, document_key, first_nsu, last_nsu, number,
           issued_at, competence, provider_cnpj, recipient_cnpj, intermediary_cnpj, amount_cents, status,
           municipality_code, event_type, metadata_sha256, received_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE ${doc.eventType === 'unverified' ? 'id=id' : `
            last_nsu = VALUES(last_nsu),
            number = COALESCE(VALUES(number), number),
            issued_at = COALESCE(VALUES(issued_at), issued_at),
            competence = COALESCE(VALUES(competence), competence),
            provider_cnpj = COALESCE(VALUES(provider_cnpj), provider_cnpj),
            recipient_cnpj = COALESCE(VALUES(recipient_cnpj), recipient_cnpj),
            intermediary_cnpj = COALESCE(VALUES(intermediary_cnpj), intermediary_cnpj),
            amount_cents = COALESCE(VALUES(amount_cents), amount_cents),
            status = CASE
              WHEN VALUES(status) IS NULL OR VALUES(status) = 'unknown' THEN COALESCE(status, VALUES(status))
              WHEN status IN ('cancelled', 'substituted') AND VALUES(status) = 'active' THEN status
              ELSE VALUES(status)
            END,
            municipality_code = COALESCE(VALUES(municipality_code), municipality_code),
            event_type = COALESCE(VALUES(event_type), event_type),
            metadata_sha256 = CASE WHEN VALUES(issued_at) IS NOT NULL
              THEN VALUES(metadata_sha256) ELSE metadata_sha256 END,
            updated_at = VALUES(updated_at)`}`,
        [documentId, batch.companyCnpj, batch.source, doc.documentKey, doc.nsu, doc.nsu,
          doc.number, issuedAt, doc.competence, doc.providerCnpj, doc.recipientCnpj, doc.intermediaryCnpj ?? null, doc.amountCents,
          doc.status, doc.municipalityCode, doc.eventType, hash, receivedAt, receivedAt]);
        await connection.execute(`INSERT INTO document_events
          (id, document_id, company_cnpj, source, nsu, number, issued_at, competence,
           amount_cents, status, event_type, metadata_sha256, received_at, review_reason, review_sha256)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [eventId, documentId, batch.companyCnpj, stream, doc.nsu, doc.number,
          issuedAt, doc.competence, doc.amountCents, doc.status, doc.eventType, hash, receivedAt, doc.reviewReason ?? null, doc.reviewHash ?? null]);
      }
      await connection.execute('UPDATE checkpoints SET last_nsu = ?, updated_at = ? WHERE company_cnpj = ? AND source = ?', [batch.lastNsu, receivedAt, batch.companyCnpj, stream]);
      await connection.commit();
      return { existed: false };
    } catch (error) {
      await connection.rollback();
      if (error.code === 'ER_DUP_ENTRY') {
        // Registered writers already serialize on their agent row. Never acknowledge a receipt
        // outside that lock after rollback, since the administrator may have just revoked it.
        if (!requireRegisteredAgent && await hasReceipt(this.pool)) return { existed: true };
        throw new ApiError(409, 'DOCUMENT_CONFLICT', 'NSU ou chave fiscal já registrada com dados diferentes');
      }
      throw error;
    } finally { connection.release(); }
  }
}
