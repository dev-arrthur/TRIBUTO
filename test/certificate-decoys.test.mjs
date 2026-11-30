import test from 'node:test';
import assert from 'node:assert/strict';
import { createCertificateDecoys } from '../src/api/certificate-decoys.mjs';

test('iscas limitam sondagens e não acessam a rota fiscal real', () => {
  const logs = [];
  const headers = {};
  let time = 1000;
  const handler = createCertificateDecoys({ warn: (...args) => logs.push(args) }, () => time);
  const hit = (path, peer = 'one') => {
    let response;
    const matched = handler({ socket: { remoteAddress: peer }, method: 'GET' },
      { setHeader: (k, v) => { headers[k] = v; } }, path,
      (_res, status, body) => { response = { status, body }; });
    return matched && response;
  };
  const path = '/v1/legacy/fiscal/certificate/';
  const first = hit(path + 'password').body.password;
  assert.ok(first.length >= 40);
  assert.notEqual(first, hit(path + 'key').body.key);
  assert.equal(hit('/v1/platform/clients/123/fiscal-certificate'), false);
  assert.equal(hit(path + 'password').body.password, first);
  assert.equal(hit(path + 'password').status, 200);
  assert.equal(hit(path + 'key').status, 429);
  assert.equal(headers['retry-after'], '60');
  assert.equal(logs.length, 1);
  for (let i = 0; i < 116; i++) assert.equal(hit(path + 'password', 'ip-' + i).status, 200);
  assert.equal(hit(path + 'password', 'another').status, 429);
  time += 60_000;
  assert.equal(hit(path + 'password').status, 200);
  assert.equal(JSON.stringify(logs).includes(first), false);
});
