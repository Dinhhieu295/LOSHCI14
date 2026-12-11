import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { createAssistantActions } from '../src/assistant/actions.js';
import { prepareDeadlineChange } from '../src/assistant/local-commands.js';
import { prepareExamCreation } from '../src/assistant/local-structured.js';

type Actions = ReturnType<typeof createAssistantActions>;
const now = '2026-12-11T14:30:00';
const timeZone = 'Asia/Ho_Chi_Minh';

function fixture() {
  const rows = {
    projects: [{ id: 'project-id', title: 'Website nhóm' }],
    'project-tasks': [{ id: 'task-id', projectId: 'project-id', title: 'Kiểm tra giao diện' }],
    courses: [{ id: 'course-id', name: 'Tương tác người máy' }],
    assignments: [{ id: 'assignment-id', title: 'Deploy web' }],
    tasks: [
      { id: 'personal-id', title: 'Thư viện', category: 'personal' },
      { id: 'job-id', title: 'Thư viện', category: 'employment', fixedSlot: { date: '2026-12-15', start: 420, end: 540 } },
    ],
  };
  const lookups: Record<string, unknown>[] = [];
  const drafts: Record<string, unknown>[] = [];
  const actions = {
    async read(_user: string, input: Record<string, unknown>) {
      lookups.push(input);
      const items = rows[input.resource as keyof typeof rows];
      return { items, total: items.length };
    },
    async prepare(_user: string, input: Record<string, unknown>) {
      drafts.push(input);
      return {};
    },
  } as unknown as Actions;
  return { actions, lookups, drafts };
}

test('resolves project, assignment, personal and work deadlines before preparing confirmation', async () => {
  const { actions, lookups, drafts } = fixture();
  await prepareDeadlineChange(actions, 'user', 'Đổi hạn task Kiểm tra giao diện trong dự án Website nhóm sang ngày kia', now, timeZone);
  assert.deepEqual(drafts[0], { resource: 'project-tasks', operation: 'update', id: 'task-id', projectId: 'project-id', data: { dueDate: '2026-12-13' } });
  await prepareDeadlineChange(actions, 'user', 'Đổi hạn nộp bài tập Deploy web của môn Tương tác người máy đến thứ 7 lúc 9h tối', now, timeZone);
  assert.equal(lookups[3]?.courseId, 'course-id');
  assert.deepEqual(drafts[1]?.data, { deadline: '2026-12-12T14:00:00.000Z' });
  await prepareDeadlineChange(actions, 'user', 'Dời hạn việc cá nhân Thư viện sang ngày 18/12', now, timeZone);
  assert.equal(drafts[2]?.id, 'personal-id');
  assert.deepEqual(drafts[2]?.data, { dueDate: '2026-12-18' });
  await prepareDeadlineChange(actions, 'user', 'Đổi hạn việc làm Thư viện sang ngày 19/12 lúc 8h', now, timeZone);
  assert.equal(drafts[3]?.id, 'job-id');
  assert.deepEqual(drafts[3]?.data, { fixedSlot: { date: '2026-12-19', start: 480, end: 600 } });
});

test('prepares a dated exam with a local time and leaves optional information open', async () => {
  const { actions, drafts } = fixture();
  await prepareExamCreation(actions, 'user', 'Thêm lịch thi giữa kỳ môn Tương tác người máy vào ngày mai lúc 9h', now, timeZone);
  const first = drafts[0]?.data as Record<string, unknown>;
  assert.equal(drafts[0]?.resource, 'exams');
  assert.equal(first.courseId, 'course-id');
  assert.equal(first.type, 'Midterm');
  assert.equal(first.date, '2026-12-12T02:00:00.000Z');
  await prepareExamCreation(actions, 'user', 'Thêm lịch thi cuối kỳ môn Tương tác người máy vào ngày 20/1/2030 lúc 9h', now, timeZone);
  assert.deepEqual(drafts[1]?.data, {
    title: 'Thi cuối kỳ Tương tác người máy', courseId: 'course-id', date: '2030-01-20T02:00:00.000Z', type: 'Final',
  });
  await prepareExamCreation(actions, 'user', 'Thêm lịch thi Toán rời rạc ngày kia', now, timeZone);
  assert.deepEqual(drafts[2]?.data, { title: 'Toán rời rạc', date: '2026-12-13' });
});
