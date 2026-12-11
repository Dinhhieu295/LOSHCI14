import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Task } from '../src/application/models.js';
import {
  buildBriefingForKind,
  buildEveningWrapUp,
  buildMorningBriefing,
  buildPreSessionNudge,
  buildUpcomingCalendar,
  buildUrgentAlert,
  computeNotificationSchedule,
  escapeTelegramHtml,
  evaluateBriefing,
  findDueNudgeEntries,
  isQuietMinute,
  type BriefingSnapshot,
} from '../src/telegram/briefing-builder.js';

function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
  return {
    projectId: null,
    category: 'personal',
    fixedSlot: null,
    plannedSlot: null,
    priority: 'Medium',
    subtasksDone: 0,
    subtasksTotal: 0,
    dueDate: null,
    assignee: '',
    status: 'todo',
    isDone: false,
    completedAt: null,
    estimate: '1h',
    actual: '0h',
    startDay: 0,
    durationDays: 1,
    baselineStart: 0,
    baselineDuration: 1,
    isMilestone: false,
    dependencies: [],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

function baseSnapshot(overrides: Partial<BriefingSnapshot> = {}): BriefingSnapshot {
  return {
    now: { date: '2026-12-07', minute: 7 * 60 + 15 }, // Monday 07:15
    timeZone: 'Asia/Ho_Chi_Minh',
    projects: [{ id: 'proj-1', title: 'Đồ án <HCI>', status: 'In Progress' }],
    tasks: [],
    courses: [
      { id: 'c-active', name: 'Thiết kế Giao diện & Tương tác', code: 'HCI101', status: 'Active' },
      { id: 'c-done', name: 'Môn đã hoàn thành', code: 'OLD999', status: 'Completed' },
    ],
    assignments: [],
    exams: [],
    courseSessions: [],
    scheduleItems: [],
    taskBlocks: [],
    freeSlotsToday: [{ date: '2026-12-07', start: 9 * 60 + 30, end: 11 * 60 + 30 }],
    availableMinutesWithin48h: 120,
    ...overrides,
  };
}

test('shows tomorrow and the next seven calendar days with recurring shifts and deadlines', () => {
  const snapshot = baseSnapshot({
    projects: [{ id: 'project', title: 'Website & HCI', status: 'Active', endDate: '2026-12-13' }],
    tasks: [
      makeTask({ id: 'work', title: 'Ca thư viện', category: 'employment', fixedSlot: { date: '2026-12-01', start: 480, end: 540 } }),
      makeTask({ id: 'planned', title: 'Việc dự kiến', plannedSlot: { date: '2026-12-08', start: 600 } }),
      makeTask({ id: 'later', title: 'Hạn ngoài tuần', dueDate: '2026-12-14' }),
      makeTask({ id: 'done', title: 'Việc đã hoàn thành', dueDate: '2026-12-08', isDone: true }),
    ],
    assignments: [
      { id: 'assignment', title: 'Nộp bài', courseId: 'c-active', deadline: '2026-12-07T18:30:00Z', status: 'Not Started', priority: 'Medium' },
    ],
    scheduleItems: [{ id: 'all-day', title: 'Sự kiện cả ngày', date: '2026-12-08', time: '' }],
  });
  const tomorrow = buildUpcomingCalendar(snapshot, 'tomorrow');
  assert.match(tomorrow, /Ngày mai · 08\/12/);
  assert.match(tomorrow, /08:00–09:00<\/code> Ca thư viện/);
  assert.match(tomorrow, /Hạn việc 10:00 · Việc dự kiến/);
  assert.match(tomorrow, /Hạn bài tập 01:30 · Nộp bài/);
  assert.match(tomorrow, /Sự kiện cả ngày/);
  assert.doesNotMatch(tomorrow, /Việc đã hoàn thành|Website/);
  const week = buildUpcomingCalendar(snapshot, 'week');
  assert.match(week, /07\/12–13\/12/);
  assert.match(week, /Website &amp; HCI/);
  assert.doesNotMatch(week, /Hạn ngoài tuần/);
  assert.match(buildUpcomingCalendar(baseSnapshot(), 'week'), /Chưa có lịch hoặc hạn/);
});

test('detects overdue, due_today, exam_soon, and slack_risk while excluding blocked & completed items', () => {
  const snapshot = baseSnapshot({
    tasks: [
      makeTask({ id: 't-overdue', title: 'Nộp báo cáo sprint', dueDate: '2026-12-06', priority: 'High' }),
      makeTask({ id: 't-slack', title: 'Hoàn thiện backend API', dueDate: '2026-12-08', estimate: '4h', priority: 'High' }),
      makeTask({ id: 't-prereq', projectId: 'proj-1', title: 'Chốt schema DB', dueDate: '2026-12-07' }),
      makeTask({ id: 't-blocked', projectId: 'proj-1', title: 'Viết UI phụ thuộc schema', dueDate: '2026-12-07', dependencies: ['t-prereq'] }),
      makeTask({ id: 't-shift', category: 'employment', title: 'Ca trực thư viện', dueDate: '2026-12-06', fixedSlot: { date: '2026-12-07', start: 13 * 60, end: 17 * 60 }, commuteMinutes: 20 }),
      makeTask({ id: 't-done', title: 'Việc đã xong', dueDate: '2026-12-06', isDone: true, status: 'done' }),
    ],
    assignments: [
      { id: 'a-old-course', title: 'Bài tập môn cũ', courseId: 'c-done', priority: 'High', deadline: '2026-12-06', status: 'Not Started' },
      { id: 'a-today', title: 'Slide thuyết trình', courseId: 'c-active', priority: 'High', deadline: '2026-12-07', status: 'In Progress', estimatedTime: '2h' },
    ],
    exams: [
      { id: 'e-tomorrow', title: 'Giữa kỳ HCI', courseId: 'c-active', date: '2026-12-08', type: 'Midterm', weight: 30, prepProgress: 60 },
      { id: 'e-old-course', title: 'Thi môn đã xong', courseId: 'c-done', date: '2026-12-07', type: 'Final', weight: 50, prepProgress: 100 },
    ],
  });

  const evaluation = evaluateBriefing(snapshot);
  const urgentIds = evaluation.urgentItems.map((i) => i.id);

  assert.ok(urgentIds.includes('t-overdue'));
  assert.ok(urgentIds.includes('t-slack'));
  assert.ok(urgentIds.includes('t-prereq'));
  assert.ok(urgentIds.includes('a-today'));
  assert.ok(urgentIds.includes('e-tomorrow'));

  // Exclusions
  assert.ok(!urgentIds.includes('t-blocked'), 'dependency-blocked task must be excluded');
  assert.ok(!urgentIds.includes('t-shift'), 'employment shift must not appear in urgent deadlines');
  assert.ok(!urgentIds.includes('t-done'), 'completed task must be excluded');
  assert.ok(!urgentIds.includes('a-old-course'), 'completed course assignment must be excluded');
  assert.ok(!urgentIds.includes('e-old-course'), 'completed course exam must be excluded');

  // Employment shift appears in today's timeline
  assert.equal(evaluation.timelineItems.length, 1);
  assert.equal(evaluation.timelineItems[0]?.source, 'employment');
  assert.equal(evaluation.timelineItems[0]?.restMinutes, 20);
});

test('computes notification windows and quiet hours from sleep schedule', () => {
  const defaultSched = computeNotificationSchedule('2026-12-07', null);
  assert.equal(defaultSched.morningMinute, 420);
  assert.equal(defaultSched.eveningMinute, 1290);
  assert.equal(isQuietMinute('2026-12-07', 23 * 60 + 30, null), true);
  assert.equal(isQuietMinute('2026-12-07', 8 * 60, null), false);

  const customSleep = {
    weekday: { bedtime: '22:30', wakeTime: '06:00' },
    afterWakeMinutes: 30,
    beforeSleepMinutes: 30,
  };
  const customSched = computeNotificationSchedule('2026-12-07', customSleep);
  assert.equal(customSched.morningMinute, 6 * 60 + 30);
  assert.equal(customSched.eveningMinute, 21 * 60 + 30);
  assert.equal(isQuietMinute('2026-12-07', 23 * 60, customSleep), true);
  assert.equal(isQuietMinute('2026-12-07', 7 * 60, customSleep), false);
});

test('escapes HTML safely, caps urgent items at 3 in morning briefing, and renders live strike-through', () => {
  const tasks = Array.from({ length: 5 }, (_, idx) =>
    makeTask({
      id: `u-${idx}`,
      projectId: 'proj-1',
      title: `Task <script>alert(${idx})</script> & "quote"`,
      dueDate: '2026-12-06',
      priority: 'High',
    }));

  const briefing = buildMorningBriefing(baseSnapshot({ tasks }));
  assert.equal(escapeTelegramHtml('<a&"b">'), '&lt;a&amp;&quot;b&quot;&gt;');
  assert.ok(!briefing.html.includes('<script>'), 'untrusted HTML tags must be escaped');
  assert.ok(briefing.html.includes('&lt;script&gt;alert(0)&lt;/script&gt;'));
  assert.ok(briefing.html.includes('…và +2 mục khẩn cấp khác'), 'should cap urgent list at 3 items');
  assert.equal(briefing.urgentCount, 5);

  // Simulate user clicking "✅ Xong" on u-0 -> completedIds includes u-0
  const updated = buildBriefingForKind(
    baseSnapshot({
      tasks: tasks.map((t, i) => (i === 0 ? { ...t, isDone: true, status: 'done' } : t)),
      completedIds: ['u-0'],
    }),
    'morning',
  );
  assert.ok(updated.html.includes('☑ <s>Task &lt;script&gt;alert(0)&lt;/script&gt;'));
});

test('formats calm-day, pre-session nudge with rest after class, and conditional evening wrap-up', () => {
  const calm = buildMorningBriefing(baseSnapshot());
  assert.equal(calm.urgentCount, 0);
  assert.ok(calm.html.includes('KHÔNG CÓ HẠN KHẨN CẤP HÔM NAY'));

  const urgentCalm = buildUrgentAlert(baseSnapshot());
  assert.equal(urgentCalm.shouldNotifyAuto, false);

  const eveningCalm = buildEveningWrapUp(baseSnapshot());
  assert.equal(eveningCalm.shouldNotifyAuto, false);

  const nudgeSnapshot = baseSnapshot({
    now: { date: '2026-12-07', minute: 7 * 60 + 40 },
    courseSessions: [
      { id: 's-1', courseId: 'c-active', weekday: 1, startTime: '08:00', endTime: '10:00', restMinutes: 20, room: 'B203', location: 'Cơ sở 1' },
    ],
  });
  const nudge = buildPreSessionNudge(nudgeSnapshot);
  assert.equal(nudge.shouldNotifyAuto, true);
  assert.ok(nudge.html.includes('Bắt đầu sau <b>20 phút</b>'));
  assert.ok(nudge.html.includes('Nghỉ sau buổi: <code>20p</code>'));
  assert.ok(nudge.html.includes('Thiết kế Giao diện &amp; Tương tác'));

  const eveningBusy = buildEveningWrapUp(baseSnapshot({
    now: { date: '2026-12-07', minute: 21 * 60 + 30 },
    tasks: [makeTask({ id: 't-unfin', title: 'Đọc tài liệu HCI', dueDate: '2026-12-08' })],
    taskBlocks: [{ id: 'blk-1', taskId: 't-unfin', date: '2026-12-07', start: 19 * 60, end: 20 * 60 }],
  }));
  assert.equal(eveningBusy.shouldNotifyAuto, true);
  assert.ok(eveningBusy.html.includes('PHIÊN HÔM NAY CHƯA ĐÁNH DẤU XONG (1)'));
  assert.ok(eveningBusy.actions.some((a) => a.kind === 'reschedule_tomorrow'));
});

test('triggers automatic pre-schedule task reminder 30 minutes before scheduled start', () => {
  const snapshot = baseSnapshot({
    now: { date: '2026-12-07', minute: 13 * 60 + 30 }, // 13:30
    tasks: [
      makeTask({ id: 't-block-30', projectId: 'proj-1', title: 'Code tính năng Telegram' }),
      makeTask({ id: 't-block-31', projectId: 'proj-1', title: 'Việc bắt đầu sau 31 phút' }),
      makeTask({ id: 't-fixed-done', title: 'Việc cố định đã xong', isDone: true, status: 'done', fixedSlot: { date: '2026-12-07', start: 13 * 60 + 45, end: 14 * 60 + 15 } }),
    ],
    taskBlocks: [
      { id: 'b-30', taskId: 't-block-30', date: '2026-12-07', start: 14 * 60, end: 15 * 60 },
      { id: 'b-31', taskId: 't-block-31', date: '2026-12-07', start: 14 * 60 + 1, end: 15 * 60 },
    ],
    courseSessions: [
      { id: 's-rest', courseId: 'c-active', weekday: 1, startTime: '14:10', endTime: '15:40', restMinutes: 120, room: '302-G2' },
    ],
  });

  const { timelineItems } = evaluateBriefing(snapshot);
  const due = findDueNudgeEntries(timelineItems, snapshot.now.minute);
  const dueIds = due.map((item) => item.id);

  assert.ok(dueIds.includes('b-30'), 'scheduled task starting in exactly 30m must trigger');
  assert.ok(!dueIds.includes('s-rest'), 'rest after class must not make the reminder arrive earlier');
  assert.ok(findDueNudgeEntries(timelineItems, snapshot.now.minute + 10).some((item) => item.id === 's-rest'));
  assert.ok(!dueIds.includes('b-31'), 'task starting in 31m must not trigger yet');
  assert.ok(!dueIds.includes('t-fixed-done'), 'completed task must not trigger');
  assert.deepEqual(findDueNudgeEntries(timelineItems, snapshot.now.minute, 45).map(({ id }) => id), ['b-30', 'b-31', 's-rest']);
  assert.deepEqual(findDueNudgeEntries(timelineItems, 14 * 60, 0).map(({ id }) => id), ['b-30']);

  const nudgeMsg = buildPreSessionNudge(snapshot, due.find((item) => item.id === 'b-30'));
  assert.equal(nudgeMsg.title, 'Nhắc trước lịch');
  assert.ok(nudgeMsg.html.includes('Bắt đầu sau <b>30 phút</b>'));
  assert.ok(nudgeMsg.html.includes('Code tính năng Telegram'));
  assert.ok(nudgeMsg.actions.some((action) => action.kind === 'done_task' && action.targetId === 't-block-30'));
});

test('reports every weekly shift on its own day and offers no completion button that could pause a recurring shift', () => {
  const monday = { date: '2026-11-30', start: 480, end: 540 };
  const friday = { date: '2026-12-04', start: 600, end: 660 };
  const lateFriday = { date: '2026-12-04', start: 780, end: 840 };
  const job = makeTask({ id: 'recurring', title: 'Làm ở thư viện', category: 'employment', fixedSlot: monday,
    weeklySlots: [monday, friday, lateFriday], commuteMinutes: 120 });
  const snapshot = baseSnapshot({ now: { date: '2026-12-11', minute: 575 }, tasks: [job] });
  const { timelineItems } = evaluateBriefing(snapshot);
  assert.deepEqual(timelineItems.map(({ start, end, restMinutes }) => [start, end, restMinutes]), [[600, 660, 120], [780, 840, 120]]);
  assert.equal(new Set(timelineItems.map((entry) => entry.dedupeKey)).size, 2);
  const nudge = buildPreSessionNudge(snapshot, timelineItems[0]);
  assert.ok(!nudge.actions.some((action) => action.kind === 'done_task'));
  assert.deepEqual(evaluateBriefing({ ...snapshot, tasks: [{ ...job, isDone: true }] }).timelineItems, []);
});
