import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarRange, calendarWeekLabel, groupCalendarPosts, calendarPostInView } from '../web/marketing-calendar-model.js';

test('planner week and month ranges include boundary dates without exceeding 42 days', () => {
  assert.deepEqual(calendarRange('2026-12-10', 'week'), { from: '2026-12-07', to: '2026-12-13', days: ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-12','2026-12-13'] });
  const month = calendarRange('2026-12-31', 'month');
  assert.equal(month.from, '2026-11-30'); assert.equal(month.to, '2027-01-03'); assert.equal(month.days.length, 35);
  assert.equal(calendarRange('2026-03-15', 'month').days.length, 42);
  assert.ok(calendarRange('2028-02-10', 'month').days.includes('2028-02-29'));
  for (const date of ['1000-01-01', '9998-12-31']) for (const view of ['week', 'month']) {
    const range = calendarRange(date, view);
    assert.ok(range.from >= '1000-01-01'); assert.ok(range.to <= '9998-12-31'); assert.ok(range.days.length <= 42);
    assert.ok(range.to >= range.from); assert.ok(range.days.includes(date));
  }
  assert.deepEqual(calendarRange('2026-02-30'), { from: '', to: '', days: [] });
});

test('week labels distinguish both months and both years when a week crosses boundaries', () => {
  assert.match(calendarWeekLabel('2026-12-01'), /novembro.*dezembro/);
  assert.match(calendarWeekLabel('2026-12-31'), /2026.*2027/);
  assert.equal(calendarWeekLabel('invalid'), '');
});

test('planner groups actual publication instants by Brasília date and keeps input order intact', () => {
  const rows = [{ id: 'late', scheduledAt: '2026-12-11T02:30:00Z' }, { id: 'early', scheduledAt: '2026-12-10T12:00:00Z' }, { id: 'next', scheduledAt: '2026-12-11T03:00:00Z' }, { id: 'unscheduled', scheduledAt: null }];
  const groups = groupCalendarPosts(rows);
  assert.deepEqual(groups.get('2026-12-10').map(x => x.id), ['early', 'late']);
  assert.deepEqual(groups.get('2026-12-11').map(x => x.id), ['next']);
  assert.equal(groups.size, 2); assert.equal(rows[0].id, 'late');
});

test('selected detail remains valid beyond the first page only inside its current context', () => {
  const item = { id: 'post', module: 'marketing', status: 'open', publicationStatus: 'planned', socialChannel: 'instagram', title: 'Educação tributária', scheduledAt: '2026-12-11T02:30:00Z' };
  const context = { date: '2026-12-10', view: 'week', channel: 'instagram', now: Date.parse('2026-12-10T12:00:00Z') };
  assert.equal(calendarPostInView(item, context), true);
  assert.equal(calendarPostInView(item, { ...context, view: 'day' }), true);
  assert.equal(calendarPostInView(item, { ...context, date: '2027-01-10' }), false);
  assert.equal(calendarPostInView(item, { ...context, search: 'educacao' }), true);
  assert.equal(calendarPostInView(item, { ...context, channel: 'facebook' }), false);
  assert.equal(calendarPostInView({ ...item, module: 'fiscal' }, context), false);
  assert.equal(calendarPostInView({ ...item, status: 'archived' }, context), false);
  assert.equal(calendarPostInView({ ...item, status: 'deleted' }, context), false);
  assert.equal(calendarPostInView({ ...item, publicationStatus: null }, { ...context, status: 'planned' }), true);
  assert.equal(calendarPostInView(item, { ...context, status: 'published' }), false);
  assert.equal(calendarPostInView(item, { ...context, view: 'overdue' }), false);
  assert.equal(calendarPostInView(item, { ...context, view: 'overdue', now: Date.parse('2026-12-12T12:00:00Z') }), true);
  assert.equal(calendarPostInView({ ...item, scheduledAt: null }, { ...context, view: 'unscheduled' }), true);
  assert.equal(calendarPostInView({ ...item, scheduledAt: null, status: 'done' }, { ...context, view: 'unscheduled' }), false);
});
