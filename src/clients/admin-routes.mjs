import { visibleIdentity, listVisibility, readVisibility, saveVisibility } from './visibility.mjs';
import { handleTechClientApp, requireClientAppManager } from './tech-admin.mjs';
import { handleSuccessDocumentRequests } from './success-document-requests.mjs';
import { assignmentOptions, directoryPermissions, listDirectory, requireDirectoryClient, requireDirectoryPermission, responsibleSelection, saveAssignments } from './directory-admin.mjs';
import { certificateRequests } from './certificate-requests.mjs';
import { canReadFiscalClient } from './fiscal-reader.mjs';
import { requestCompanyFiscalSync } from './fiscal-sync.mjs';
import { handleClientConsultations } from './followups.mjs';
import { randomUUID } from 'node:crypto';
import { ApiError } from '../api/validation.mjs';
import { importS3d, s3dSource } from './s3d-import.mjs';
import { S3D_MAX_BYTES } from './s3d-csv.mjs';
import { prepareClientActivation } from './access-store.mjs';
import { clientFields, companyGroupNames } from './profile-fields.mjs';

const CLIENT = /^\/clients\/(\d{11}|[a-z\d]{12}\d{2}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i;

const directoryAction = /^\/clients\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/(deactivate|reactivate|responsibles)$/i;

const operationalFields = ['certificate', 'modules', 'consumerSchedule', 'invoiceSchedule',
  'serviceInvoiceSchedule', 'gobSchedule', 'notesProvider'];

function requireProfileFieldAccess(user, input) {
  if (user.role !== 'admin' && operationalFields.some(key => Object.hasOwn(input, key))) {
    throw new ApiError(403, 'FORBIDDEN', 'A configuração de certificados, coletas fiscais e módulos do portal exige acesso administrativo.');
  }
}

export function createClientAdminRouter({ clients, certificates, accessStore, accessAdmin, workspaceStore, documentRequests, questor, adnCollection, gobCollection }) {
  const a1 = certificateRequests(clients, certificates);
  async function withCertificate(client) {
    return { ...client, certificate: await certificates.status(client.id) };
  }

  function disableAccess(connection, id, actorId) {
    return accessStore.revokeInTransaction(connection, { id }, actorId);
  }

  return {
    disableAccess,
    async handleHttp(context) {
      const { req, res, route, user, send, readBody, requireAdmin, logger } = context;
      if (route === '/clients/admin-app-search') return accessAdmin.handleHttp(context);
      if (route === '/clients/visibility' && req.method === 'GET') {
        requireAdmin(user);
        return send(res, 200, await listVisibility(clients, user));
      }
      const visibility = /^\/clients\/([^/]+)\/visibility$/.exec(route);
      if (visibility) {
        requireAdmin(user);
        const client = await clients.get(visibility[1]);
        if (!client) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
        if (req.method === 'GET') return send(res, 200, await readVisibility(clients.pool, client.id, user._id));
        if (req.method === 'PUT') return send(res, 200, await saveVisibility(clients, client.id, await readBody(req), user._id));
        throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
      }
      const key = /^\/clients\/(?:app\/)?([^/]+)/.exec(route)?.[1];
      if (key && !visibleIdentity(user, key)) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
      if (route.startsWith('/clients/success/document-requests')) {
        return handleSuccessDocumentRequests(context, clients, documentRequests);
      }
      if (route === '/clients/app' || route.startsWith('/clients/app/')) {
        return handleTechClientApp(context, clients, workspaceStore, documentRequests);
      }
      if (/^\/clients\/[^/]+\/access(?:\/reset|\/assist|\/admin)?$/.test(route)) {
        const result = await accessAdmin.handleHttp({ ...context, requireAdmin: requireClientAppManager });
        if (result !== false) return result;
      }
      requireDirectoryPermission(user, 'read');
      const { method } = req;
      try {
        const fiscalSync = /^\/clients\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/fiscal-sync$/i.exec(route);
        if (fiscalSync) {
          requireAdmin(user);
          if (method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use POST para solicitar uma consulta fiscal.');
          const input = await readBody(req, 1024);
          if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length || new URL(req.url, 'http://localhost').search) {
            throw new ApiError(400, 'FISCAL_SYNC_INPUT', 'A solicitação utiliza a empresa selecionada.');
          }
          const client = await requireDirectoryClient(clients, user, await clients.get(fiscalSync[1].toLowerCase()));
          if (!canReadFiscalClient(user, client)) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
          if (client.type !== 'pj' || !client.active || !/^\d{14}$/.test(client.cnpj || '')) {
            throw new ApiError(409, 'FISCAL_SYNC_INELIGIBLE', 'Escolha uma empresa ativa com CNPJ numérico.');
          }
          const result = await requestCompanyFiscalSync(client, user, { questor, adnCollection, gobCollection }, logger);
          return send(res, 200, result);
        }
        if (route === '/clients/imports/s3d' && method === 'POST') {
          requireAdmin(user);
          requireDirectoryPermission(user, 'create');
          requireDirectoryPermission(user, 'edit');
          const input = await readBody(req, S3D_MAX_BYTES * 2 + 1024);
          return send(res, 200, await importS3d(clients, user, input));
        }
        const s3d = /^\/clients\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/source\/s3d$/i.exec(route);
        if (s3d && method === 'GET') {
          requireAdmin(user);
          return send(res, 200, await s3dSource(clients,user,s3d[1].toLowerCase()));
        }
        const fiscalCertificate = /^\/clients\/([a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})\/fiscal-certificate$/i.exec(route);
        if (fiscalCertificate) {
          if (method === 'PUT') requireDirectoryPermission(user, 'edit');
          return await a1.company(context, fiscalCertificate[1].toLowerCase());
        }
        const action = directoryAction.exec(route);
        if (action) {
          const [, id, name] = action;
          if ((name === 'deactivate' || name === 'reactivate') && method === 'POST') {
            requireDirectoryPermission(user, name);
            const client = await clients.setActive(id, name === 'reactivate', user._id, disableAccess,
              (db, current) => requireDirectoryClient(clients, user, current, db));
            return send(res, 200, { client });
          }
          if (name === 'responsibles' && ['GET', 'PUT'].includes(method)) {
            requireDirectoryPermission(user, 'assign');
            const client = await clients.get(id);
            if (!client) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
            const result = method === 'GET' ? await assignmentOptions(clients, client)
              : await saveAssignments(clients, client, responsibleSelection(await readBody(req)), user._id);
            return send(res, 200, result);
          }
          throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
        }
        if (route.includes('/pendencias/') || route.includes('/consultas/')) {
          requireAdmin(user);
          return await handleClientConsultations(context, clients, certificates);
        }
        if (route === '/clients/groups') {
          if (method === 'GET') return send(res, 200, { groups: await clients.listGroups(user) });
          if (method === 'POST') {
            requireAdmin(user);
            requireDirectoryPermission(user, 'edit');
            const { groups } = await readBody(req);
            return send(res, 200, { groups: await clients.saveGroups(companyGroupNames(groups), user._id, user) });
          }
        }
        if (method === 'GET' && route === '/clients/config') {
          return send(res, 200, { certificateUploadConfigured: user.role === 'admin' && certificates.configured });
        }
        if (method === 'POST' && route === '/clients/certificate/verify') {
          requireAdmin(user);
          return await a1.verify(context);
        }
        if (route === '/clients') {
          if (method === 'GET') return send(res, 200, { clients: await listDirectory(clients, user), permissions: directoryPermissions(user) });
          if (method === 'POST') {
            requireDirectoryPermission(user, 'create');
            const input = await readBody(req, 900_000);
            if (input.active === false) requireDirectoryPermission(user, 'delete');
            requireProfileFieldAccess(user, input);
            const fields = clientFields(input);
            const id = randomUUID();
            const certificate = await a1.profileChange(context, input.certificate, id);
            const activation = fields.active && user.role === 'admin' ? prepareClientActivation() : null;
            let access;
            const client = await clients.create(fields, user._id, {
              id,
              afterWrite: async (connection, record) => {
                if (user.role !== 'admin') {
                  await connection.execute('INSERT INTO platform_client_responsibles (client_id,user_id) VALUES (?,?)', [record.id,user._id]);
                }
                await a1.save(connection, record.id, certificate, user);
                if (activation) {
                  access = await accessStore.installActivation(connection, {
                    clientId: record.id, username: record.document, activation, actorId: user._id,
                  });
                }
              },
            });
            return send(res, 201, { client: await withCertificate(client),
              ...(activation ? { access, activationCode: activation.code, activationExpiresAt: activation.expiresAt } : {}),
            });
          }
        }
        const match = CLIENT.exec(route);
        if (match && ['GET', 'PATCH', 'DELETE'].includes(method)) {
          if (method === 'PATCH') requireDirectoryPermission(user, 'edit');
          if (method === 'DELETE') requireDirectoryPermission(user, 'delete');
          const current = await requireDirectoryClient(clients, user, await clients.get(match[1]));
          if (method === 'DELETE') {
            const client = await clients.setActive(current.id, false, user._id, disableAccess,
              (db, record) => requireDirectoryClient(clients, user, record, db));
            return send(res, 200, { client });
          }
          if (method === 'GET') return send(res, 200, { client: await withCertificate(current) });
          const input = await readBody(req, 900_000);
          requireProfileFieldAccess(user, input);
          if (input.active === false && current.active) requireDirectoryPermission(user, 'deactivate');
          if (input.active === true && !current.active) requireDirectoryPermission(user, 'reactivate');
          const fields = clientFields(input, { partial: true });
          const certificate = await a1.profileChange(context, input.certificate, current.id);
          const expectedGroupNames = input.expectedGroupNames === undefined ? undefined
            : clientFields({groupNames:input.expectedGroupNames}, {partial:true}).groupNames;
          const updated = await clients.update(current.id, fields, user._id, {
            expectedGroupNames,
            afterWrite: async (connection, record, previous) => {
              await requireDirectoryClient(clients, user, previous, connection);
              if (previous.active !== record.active) requireDirectoryPermission(user, 'delete');
              if (certificate !== undefined) await clients.assertVisible(record.id, user, connection);
              await a1.save(connection, record.id, certificate, user);
              if (previous.active && !record.active) await disableAccess(connection, record.id, user._id);
            },
          });
          if (!updated) throw new ApiError(404, 'CLIENT_NOT_FOUND', 'Cliente não encontrado.');
          return send(res, 200, { client: await withCertificate(updated) });
        }
        if (accessAdmin && await accessAdmin.handleHttp(context) !== false) return;
        throw new ApiError(404, 'NOT_FOUND', 'Rota inexistente');
      } catch (error) {
        if (error instanceof ApiError) throw error;
        logger.error('Falha na administração de clientes', { code: error.code });
        throw new ApiError(500, 'CLIENT_ERROR', 'Não foi possível concluir a operação do cliente.');
      }
    },
  };
}
