import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCourseCreation } from '../src/assistant/course-create.js';

const now = '2026-12-11T14:52:00';

test('reads Vietnamese course name and credits from the Telegram request without calling a model', () => {
  assert.deepEqual(readCourseCreation('Thêm môn Phương pháp tính, 3 tín chỉ', now), {
    name: 'Phương pháp tính', credits: 3,
  });
  assert.deepEqual(readCourseCreation('Tạo môn học Phương pháp tính với 3,5 TC.', now), {
    name: 'Phương pháp tính', credits: 3.5,
  });
  assert.deepEqual(readCourseCreation('Thêm môn Giải tích 3', now), { name: 'Giải tích 3' });
  assert.deepEqual(readCourseCreation('Thêm môn Mã hóa', now), { name: 'Mã hóa' });
  assert.deepEqual(readCourseCreation('Thêm môn, 3 tín chỉ', now), { credits: 3 });
});

test('reads only supplied course details and keeps the associated schedule partial', () => {
  assert.deepEqual(readCourseCreation('Thêm môn Vi xử lý mã KT200, tín chỉ: 3, giảng viên Nguyễn An, lịch học thứ 3', now), {
    name: 'Vi xử lý', code: 'KT200', credits: 3, instructor: 'Nguyễn An', schedule: { weekday: 2 },
  });
  assert.deepEqual(readCourseCreation('Thêm môn Vi xử lý lịch học thứ 3 từ 08:00 đến 10:00', now), {
    name: 'Vi xử lý', schedule: { weekday: 2, startTime: '08:00', endTime: '10:00' },
  });
  assert.equal(readCourseCreation('Thêm môn Vi xử lý rồi thêm công việc', now), undefined);
  assert.equal(readCourseCreation('Thêm bài tập Vi xử lý', now), undefined);
});
