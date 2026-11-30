import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

// The identifier is private to this installation. Each company gets its own
// authenticated reference even if an authorized representative uses one A1 twice.
export function objectIdFor(key, certificateDer) {
  return createHmac('sha256', key).update('tributo/a1/v2/identity\0').update(certificateDer).digest();
}

export function companyBinding(key, clientId, objectId) {
  const tag = createHmac('sha256', key).update('tributo/a1/v2/company\0').update(clientId).update('\0').update(objectId).digest();
  return Buffer.concat([Buffer.from([2]), tag]);
}

function fieldKey(master, id, field) {
  return Buffer.from(hkdfSync('sha256', master, id, 'tributo/a1/v2/' + field, 32));
}

export function sealField(master, objectId, field, plaintext) {
  const key = fieldKey(master, objectId, field);
  try {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(objectId);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  } finally {
    key.fill(0);
  }
}

function decryptField(key, envelope, aad) {
  if (envelope.length <= 28) throw new Error('Invalid A1 envelope');
  const decipher = createDecipheriv('aes-256-gcm', key, envelope.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(envelope.subarray(12, 28));
  const plaintext = decipher.update(envelope.subarray(28));
  try {
    decipher.final();
    return plaintext;
  } catch (error) {
    plaintext.fill(0);
    throw error;
  }
}

function openField(master, objectId, field, data) {
  const key = fieldKey(master, objectId, field);
  try {
    return decryptField(key, data, objectId);
  } finally {
    key.fill(0);
  }
}

export function openCredentials(master, clientId, row) {
  if (row.encrypted[0] === 1) {
    const data = decryptField(master, row.encrypted.subarray(1), Buffer.from('maximum-client-a1/v1:' + clientId, 'ascii'));
    try {
      const length = data.readUInt16BE();
      if (!length || length + 2 >= data.length) throw new Error('Invalid A1 envelope');
      return { password: Buffer.from(data.subarray(2, length + 2)), pfx: Buffer.from(data.subarray(length + 2)) };
    } finally {
      data.fill(0);
    }
  }
  if (!row.object_id || !timingSafeEqual(row.encrypted, companyBinding(master, clientId, row.object_id))) {
    throw new Error('Invalid A1 binding');
  }
  const password = openField(master, row.object_id, 'password', row.sealed_password);
  try {
    return { password, pfx: openField(master, row.object_id, 'archive', row.sealed_pfx) };
  } catch (error) {
    password.fill(0);
    throw error;
  }
}
