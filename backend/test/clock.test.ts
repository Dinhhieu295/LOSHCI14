import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as browserClock from '../../frontend/src/clock.js';
import * as serverClock from '../src/application/clock.js';
import { readStudySession } from '../src/assistant/study-session.js';
import { readTaskTime } from '../src/assistant/task-time.js';
import { clockTimeSchema, endOfDayClockSchema } from '../src/http/clock-schema.js';

for (const [name, clock] of [['frontend', browserClock], ['backend', serverClock]] as const) {
  test(`${name} distinguishes midnight aliases from noon and other AM/PM times`, () => {
    for (const [input, minute] of [
      ['12:00 PM', 0], [' 00:00 am ', 0], ['12:00 AM', 0], ['00:00', 0],
      ['12:00', 720], ['12:30 PM', 750], ['01:00 PM', 780], ['9:30 am', 570],
    ] as const) assert.equal(clock.parseClockMinutes(input), minute, input);
    for (const input of ['24:00', '00:15 AM', '13:00 PM', '12:60 PM', '12:00 PM extra']) {
      assert.equal(clock.parseClockMinutes(input), undefined, input);
    }
    assert.deepEqual(clock.parseTimeRange('12:00 PM–01:30 AM'), [0, 90]);
    assert.deepEqual(clock.parseTimeRange('20:00 đến 00:00 AM'), [1200, 1440]);
    assert.deepEqual(clock.parseTimeRange('20:00–24:00'), [1200, 1440]);
    assert.deepEqual(clock.parseTimeRange('12:00–13:00'), [720, 780]);
  });
}

test('clock schemas distinguish cyclic time from the end of a calendar day', () => {
  assert.equal(clockTimeSchema.parse('12:00 PM'), '00:00');
  assert.equal(clockTimeSchema.parse('00:00 AM'), '00:00');
  assert.equal(clockTimeSchema.parse('12:00'), '12:00');
  assert.equal(endOfDayClockSchema.parse('12:00 PM'), '24:00');
  assert.equal(endOfDayClockSchema.parse('00:00 AM'), '24:00');
  assert.equal(browserClock.timeLabel(1440), '00:00');
});

test('assistant parses both midnight aliases in task and study session requests', () => {
  const now = '2026-12-03 11:45';
  for (const alias of ['12:00 PM', '00:00 AM']) {
    assert.deepEqual(readTaskTime(`lúc ${alias} ngày mai`, now), { slot: { date: '2026-12-04', start: 0 } });
    assert.deepEqual(readTaskTime(`ngày mai từ 9:00 PM đến ${alias}`, now), { slot: { date: '2026-12-04', start: 1260, end: 1440 } });
    assert.deepEqual(readStudySession(`môn Tin thứ sáu từ ${alias} đến 1:30 AM, phòng A101`, now), {
      course: 'Tin', data: { weekday: 5, startTime: '00:00', endTime: '01:30', room: 'A101' },
    });
    assert.deepEqual(readStudySession(`thứ sáu từ 20:00 đến ${alias}`, now).data,
      { weekday: 5, startTime: '20:00', endTime: '24:00' });
  }
  assert.deepEqual(readTaskTime('12:00 ngày mai', now), { slot: { date: '2026-12-04', start: 720 } });
});
