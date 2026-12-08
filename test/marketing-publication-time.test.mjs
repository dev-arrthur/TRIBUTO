import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  publicationDateParts, publicationToday, publicationIso, validPublicationDate,
  shiftPublicationDay, shiftPublicationMonth, publicationState,
} from '../web/marketing-publication-time.js';

const now = Date.parse('2026-12-08T17:00:00.000Z');
const scheduled = { status: 'open', publicationStatus: 'planned', scheduledAt: '2026-12-08T17:00:00.000Z' };

test('publication dates validate actual calendar days, including leap years', () => {
  for (const value of ['2026-12-08', '2028-02-29', '2026-01-31', '2027-12-31']) assert.equal(validPublicationDate(value), true, value);
  for (const value of ['', null, undefined, '2026-2-08', '2026-12-8', '2026-02-29', '2026-02-30', '2026-04-31', '2026-00-08', '2026-13-08', '2026-12-00', '2026-12-32', '2026-12-08T00:00:00Z']) assert.equal(validPublicationDate(value), false, String(value));
});

test('Brasília wall-clock scheduling round-trips through an explicit UTC instant', () => {
  assert.equal(publicationIso('2026-12-08', '14:00'), '2026-12-08T17:00:00.000Z');
  assert.equal(publicationIso('2026-12-31', '23:59'), '2027-01-01T02:59:00.000Z');
  assert.equal(publicationIso('2026-12-08', '00:00'), '2026-12-08T03:00:00.000Z');
  assert.deepEqual(publicationDateParts(publicationIso('2026-12-31', '23:59')), { date: '2026-12-31', time: '23:59' });
  for (const time of ['', null, undefined, '9:00', '24:00', '23:60', '-1:30', '12:00:01', '12:30Z']) assert.equal(publicationIso('2026-12-08', time), null, String(time));
  assert.equal(publicationIso('2026-02-30', '12:00'), null);
});

test('publication date labels use the Brazilian day across UTC midnight', () => {
  assert.deepEqual(publicationDateParts('2026-12-08T02:59:59Z'), { date: '2026-12-07', time: '23:59' });
  assert.deepEqual(publicationDateParts('2026-12-08T03:00:00Z'), { date: '2026-12-08', time: '00:00' });
  assert.equal(publicationToday(new Date('2027-01-01T01:00:00Z')), '2026-12-31');
  assert.deepEqual(publicationDateParts(new Date('2026-12-08T17:00:00Z')), { date: '2026-12-08', time: '14:00' });
  for (const value of ['', null, undefined, 'invalid']) assert.deepEqual(publicationDateParts(value), { date: '', time: '' });
});

test('publication conversion is independent of the device time zone', () => {
  const moduleUrl = new URL('../web/marketing-publication-time.js', import.meta.url).href;
  const script = `import { publicationIso, publicationDateParts, publicationToday } from ${JSON.stringify(moduleUrl)};
    process.stdout.write(JSON.stringify([
      publicationIso('2026-12-08','14:00'),
      publicationDateParts('2026-12-08T02:30:00Z'),
      publicationToday(new Date('2026-12-08T02:30:00Z'))
    ]));`;
  const expected = ['2026-12-08T17:00:00.000Z', { date: '2026-12-07', time: '23:30' }, '2026-12-07'];
  for (const zone of ['UTC', 'Pacific/Honolulu', 'Asia/Tokyo', 'America/Sao_Paulo']) {
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: zone }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(output), expected, zone);
  }
});

test('historical São Paulo daylight-saving gaps are rejected without moving the requested hour', () => {
  assert.equal(publicationIso('2018-11-04', '00:30'), null);
  assert.equal(publicationIso('2018-11-04', '01:30'), '2018-11-04T03:30:00.000Z');
  assert.equal(publicationIso('2018-11-03', '09:00'), '2018-11-03T12:00:00.000Z');
});

test('day navigation crosses leap days and year boundaries without changing the date unexpectedly', () => {
  assert.equal(shiftPublicationDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftPublicationDay('2027-01-01', -1), '2026-12-31');
  assert.equal(shiftPublicationDay('2028-02-28', 1), '2028-02-29');
  assert.equal(shiftPublicationDay('2028-02-28', 2), '2028-03-01');
  assert.equal(shiftPublicationDay('2026-12-08', -7), '2026-12-01');
  assert.equal(shiftPublicationDay('invalid', 1), '');
});

test('month navigation clamps the chosen day to the target month', () => {
  assert.equal(shiftPublicationMonth('2026-01-31', 1), '2026-02-28');
  assert.equal(shiftPublicationMonth('2028-01-31', 1), '2028-02-29');
  assert.equal(shiftPublicationMonth('2026-03-31', -1), '2026-02-28');
  assert.equal(shiftPublicationMonth('2026-12-31', 1), '2027-01-31');
  assert.equal(shiftPublicationMonth('2026-03-31', -3), '2025-12-31');
  assert.equal(shiftPublicationMonth('2026-02-28', 1), '2026-03-28');
  assert.equal(shiftPublicationMonth('invalid', 1), '');
});

test('publication state distinguishes task completion, readiness, publication and exact overdue boundary', () => {
  assert.equal(publicationState(scheduled, now - 1).key, 'planned');
  assert.equal(publicationState(scheduled, now).key, 'planned');
  assert.equal(publicationState(scheduled, now + 1).key, 'overdue');
  assert.equal(publicationState({ ...scheduled, publicationStatus: 'ready' }, now).key, 'ready');
  assert.equal(publicationState({ ...scheduled, publicationStatus: 'ready' }, now + 1).key, 'overdue');
  assert.equal(publicationState({ ...scheduled, status: 'done' }, now + 1).key, 'done');
  assert.equal(publicationState({ ...scheduled, status: 'archived' }, now + 1).key, 'archived');
  assert.equal(publicationState({ ...scheduled, status: 'done', publicationStatus: 'published' }, now + 1).key, 'published');
  assert.equal(publicationState({ ...scheduled, scheduledAt: null }, now).key, 'unscheduled');
  assert.equal(publicationState({ ...scheduled, scheduledAt: 'invalid' }, now).key, 'unscheduled');
});
