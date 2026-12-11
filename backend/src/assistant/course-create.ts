import { readStudySession } from './study-session.js';

export const newCourseRequest = /^(?:(?:hãy|giúp mình|giúp tôi)\s+)?(?:thêm|tạo)\s+môn(?:\s+học)?(?=$|[\s,.:!?])/iu;
const courseFields = /(?<![^\s,])(?:(?<creditCount>\d+(?:[.,]\d+)?)\s*(?:tín\s+chỉ|tc)(?=$|[\s,.!?])|(?<creditLabel>(?:số\s+)?tín\s+chỉ)|(?<codeLabel>mã(?:\s+môn(?:\s+học)?)?)|(?<instructorLabel>giảng\s+viên|gv)|(?<scheduleLabel>lịch\s+học|ca\s+học|buổi\s+học))(?=$|[\s,.:=!?])/giu;
const groupedRequest = /(?:[;\n]\s*|\s+(?:rồi|sau đó|đồng thời|và)\s+)(?:thêm|tạo|sửa|xóa|đổi|dời)\s/iu;
const clean = (text: string) => text.trim().replace(/^[\s,:=“"'‘]+|[\s,.!?… ”"'’]+$/gu, '').replace(/^là\s+/iu, '');

export function readCourseCreation(request: string, now: string): Record<string, unknown> | undefined {
  const text = request.normalize('NFC').trim();
  const prefix = newCourseRequest.exec(text);
  if (!prefix || groupedRequest.test(text)) return undefined;
  const body = clean(text.slice(prefix[0].length));
  const sections = [...body.matchAll(courseFields)].filter((section) => {
    if (section.groups?.codeLabel?.toLocaleLowerCase('vi') !== 'mã') return true;
    const suffix = body.slice(section.index + section[0].length);
    const firstWord = /^\s+([^\s,.!?]+)/u.exec(suffix)?.[1];
    return /^\s*[:=]|^\s+là\s+/iu.test(suffix) || Boolean(firstWord && (/\d/u.test(firstWord) || /^[A-Z][A-Z_-]+$/u.test(firstWord)));
  });
  const rawName = body.slice(0, sections[0]?.index ?? body.length);
  const name = clean((sections.length ? rawName.replace(/\s+(?:với|có|và)\s*$/iu, '') : rawName)
    .replace(/^tên(?:\s+môn(?: học)?)?(?=\s|:|=)\s*/iu, ''));
  const data: Record<string, unknown> = name ? { name } : {};

  for (const [index, section] of sections.entries()) {
    const value = clean(body.slice(section.index + section[0].length, sections[index + 1]?.index ?? body.length));
    const { creditCount, creditLabel, codeLabel, instructorLabel, scheduleLabel } = section.groups ?? {};
    if (creditCount || creditLabel) {
      const count = creditCount ?? value;
      if (!count) continue;
      if ((creditCount && value) || !/^\d+(?:[.,]\d+)?$/u.test(count) || Object.hasOwn(data, 'credits')) return undefined;
      const credits = Number(count.replace(',', '.'));
      if (credits <= 100) data.credits = credits;
    } else if (codeLabel && value) {
      if (!/^\S{1,40}$/u.test(value) || Object.hasOwn(data, 'code')) return undefined;
      data.code = value;
    } else if (instructorLabel && value) {
      if (Object.hasOwn(data, 'instructor')) return undefined;
      data.instructor = value;
    } else if (scheduleLabel && value) {
      const { data: schedule } = readStudySession(value, now);
      if (Object.keys(schedule).length) data.schedule = schedule;
    }
  }
  return data;
}
