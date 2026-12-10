import test from 'node:test';
import assert from 'node:assert/strict';
import { publicationCountdown, attentionPosts } from '../web/marketing-countdown.js';

const now = Date.parse('2026-12-08T14:30:00.000Z');
const item = (id, scheduledAt, more = {}) => ({ id, module: 'marketing', status: 'open', publicationStatus: 'planned', scheduledAt, ...more });

test('publication countdown preserves the exact 24-hour boundary and never displays negatives', () => {
  assert.deepEqual(publicationCountdown('2026-12-11T14:30:00Z', now), { text: '72:00:00', remaining: 259200, state: 'scheduled' });
  assert.deepEqual(publicationCountdown('2026-12-09T14:30:00Z', now), { text: '24:00:00', remaining: 86400, state: 'scheduled' });
  assert.deepEqual(publicationCountdown('2026-12-08T15:30:00Z', now), { text: '01:00:00', remaining: 3600, state: 'soon' });
  assert.deepEqual(publicationCountdown('2026-12-08T14:30:00.001Z', now), { text: '00:00:01', remaining: 1, state: 'soon' });
  assert.deepEqual(publicationCountdown('2026-12-08T14:30:00Z', now), { text: '00:00:00', remaining: 0, state: 'due' });
  assert.deepEqual(publicationCountdown('2026-12-01T14:30:00Z', now), { text: '00:00:00', remaining: 0, state: 'due' });
});

test('publication countdown does not reinterpret a date-only task deadline as a posting time', () => {
  for (const invalid of [null, undefined, '', '2026-12-08', 'not-a-date', '2026-12-08T14:30:00']) assert.equal(publicationCountdown(invalid, now), null);
  assert.equal(publicationCountdown('2026-12-08T11:31:00-03:00', now).text, '00:01:00');
  assert.equal(publicationCountdown('2026-12-08T11:31:00-03:00', NaN), null);
});

test('attention list includes 72 hours exactly, keeps overdue posts and excludes records outside its scope', () => {
  const result = {
    items: [
      item('exact', '2026-12-11T14:30:00Z'),
      item('too-far', '2026-12-11T14:30:00.001Z'),
      item('tomorrow', '2026-12-09T14:30:00.001Z'),
      item('two-days', '2026-12-10T14:30:00Z'),
      item('soon', '2026-12-08T14:31:00Z'),
      item('done', '2026-12-08T14:31:00Z', { status: 'done' }),
      item('published', '2026-12-08T14:31:00Z', { publicationStatus: 'published' }),
      item('archived', '2026-12-08T14:31:00Z', { status: 'archived' }),
      item('deleted', '2026-12-08T14:31:00Z', { status: 'deleted' }),
      item('other', '2026-12-08T14:31:00Z', { module: 'fiscal' }),
      item('date-only', '2026-12-08'),
    ],
    overdueItems: [item('late', '2026-12-07T14:30:00Z'), item('soon', '2026-12-08T14:31:00Z')],
  };
  assert.deepEqual(attentionPosts(result, now).map(item => item.id), ['late', 'soon', 'tomorrow', 'two-days', 'exact']);
  assert.deepEqual(attentionPosts(null, now), []);
  assert.deepEqual(attentionPosts(result, NaN), []);
});
