import { randomUUID } from 'node:crypto';
import type { StudyItem, StudyResourceName, StudySummary } from '../models.js';
import type { StudyRepository } from '../ports/repositories.js';
import { ApplicationError } from '../errors.js';

export class StudyService {
  constructor(private readonly repository: StudyRepository) {}

  list(userId: string, resource: StudyResourceName): Promise<StudyItem[]> {
    return this.repository.listStudyItems(userId, resource);
  }

  assertCourseIdentityAvailable(userId: string, fields: { name?: string; code?: string }, courseId?: string) {
    return this.repository.assertCourseIdentityAvailable(userId, fields, courseId);
  }

  async create(userId: string, resource: StudyResourceName, input: Record<string, unknown>): Promise<StudyItem> {
    await this.ensureCourseOwnership(userId, input);
    return this.repository.createStudyItem(userId, resource, input, randomUUID(), new Date().toISOString());
  }

  createCourseWithSession(userId: string, course: Record<string, unknown>, session: Record<string, unknown>) {
    return this.repository.createStudyItem(userId, 'courses', course, randomUUID(), new Date().toISOString(),
      { id: randomUUID(), data: session });
  }

  async update(userId: string, resource: StudyResourceName, id: string, patch: Record<string, unknown>): Promise<StudyItem> {
    if (!Object.keys(patch).length) throw new ApplicationError('EMPTY_UPDATE', 'Cần ít nhất một trường để cập nhật.');
    await this.ensureCourseOwnership(userId, patch);
    const updated = await this.repository.updateStudyItem(userId, resource, id, patch, new Date().toISOString());
    if (!updated) throw new ApplicationError('RESOURCE_ITEM_NOT_FOUND', 'Không tìm thấy dữ liệu.');
    return updated;
  }

  async delete(userId: string, resource: StudyResourceName, id: string): Promise<void> {
    if (!(await this.repository.deleteStudyItem(userId, resource, id))) {
      throw new ApplicationError('RESOURCE_ITEM_NOT_FOUND', 'Không tìm thấy dữ liệu.');
    }
  }

  async summary(userId: string, semester?: string): Promise<StudySummary> {
    const [allCourses, allAssignments, logs] = await Promise.all([
      this.repository.listStudyItems(userId, 'courses'),
      this.repository.listStudyItems(userId, 'assignments'),
      this.repository.listStudyItems(userId, 'study-logs'),
    ]);
    const courses = semester ? allCourses.filter((course) => course.semester === semester) : allCourses;
    const courseIds = new Set(courses.map(course => course.id));
    const assignments = semester ? allAssignments.filter(item => courseIds.has(String(item.courseId))) : allAssignments;
    const loggedMinutes = logs.reduce((sum, log) =>
      (log.courseId ? courseIds.has(String(log.courseId)) : !semester) ? sum + Number(log.durationMinutes) : sum, 0);
    const timedSeconds = courses.reduce((sum, course) => sum + Number(course.trackedSeconds ?? 0), 0);
    return {
      semester: semester ?? null,
      activeCourses: courses.filter((course) => course.status === 'Active').length,
      totalStudyHours: Number(((loggedMinutes * 60 + timedSeconds) / 3600).toFixed(1)),
      targetStudyHours: courses.reduce((sum, course) => sum + Number(course.aimStudyHours ?? 0), 0),
      pendingAssignments: assignments.filter((item) => item.status !== 'Completed').length,
      assignments: assignments.length,
    };
  }

  private async ensureCourseOwnership(userId: string, input: Record<string, unknown>): Promise<void> {
    const courseId = input.courseId;
    if (typeof courseId !== 'string') return;
    if (!(await this.repository.ownsCourse(userId, courseId))) {
      throw new ApplicationError('INVALID_COURSE', 'Môn học không thuộc tài khoản này.');
    }
  }
}
