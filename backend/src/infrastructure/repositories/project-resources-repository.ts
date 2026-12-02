import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { ApplicationError } from '../../application/errors.js';
import { db } from '../../database/index.js';
import type { Database } from '../../database/types.js';

export class ProjectResourcesRepository {
  constructor(private readonly scope: 'project' | 'course' = 'project') {}

  private get areaTable() { return this.scope === 'course' ? 'courses' : 'projects'; }
  private get areaColumn() { return this.scope === 'course' ? 'course_id' : 'project_id'; }
  private get itemTable() { return this.scope === 'course' ? 'assignments' : 'tasks'; }
  private get itemColumn() { return this.scope === 'course' ? 'assignment_id' : 'task_id'; }
  private get fileFields() { return ['id', `${this.itemColumn} as taskId`, 'name', 'size_bytes as size', 'created_at as createdAt'] as const; }

  private workspace(connection: Kysely<Database>, userId: string, workspaceId: string) {
    return connection.selectFrom(this.areaTable).select('id').where('id', '=', workspaceId).where('user_id', '=', userId);
  }

  private async requireWorkspace(connection: Kysely<Database>, userId: string, workspaceId: string) {
    const query = this.workspace(connection, userId, workspaceId);
    if (!(await query.executeTakeFirst())) {
      throw new ApplicationError('PROJECT_NOT_FOUND', this.scope === 'course' ? 'Không tìm thấy môn học.' : 'Không tìm thấy dự án.');
    }
  }

  private workspaceFiles(workspaceId: string) {
    return db.selectFrom('project_task_files').where((eb) => eb.or([
      eb(this.areaColumn, '=', workspaceId),
      eb(this.itemColumn, 'in', eb.selectFrom(this.itemTable).select('id').where(this.areaColumn, '=', workspaceId)),
    ]));
  }

  private async requireTask(connection: Kysely<Database>, workspaceId: string, taskId: string, lock = false) {
    const query = connection.selectFrom(this.itemTable).select(['id', 'title']).where('id', '=', taskId).where(this.areaColumn, '=', workspaceId);
    const task = await (lock ? query.forShare() : query).executeTakeFirst();
    if (!task) throw new ApplicationError('TASK_NOT_FOUND', this.scope === 'course' ? 'Không tìm thấy bài tập trong môn này.' : 'Không tìm thấy task trong dự án này.');
    return task;
  }

  async listFiles(userId: string, workspaceId: string) {
    await this.requireWorkspace(db, userId, workspaceId);
    return this.workspaceFiles(workspaceId).select(this.fileFields).orderBy('created_at', 'desc').orderBy('id').execute();
  }

  addFile(userId: string, workspaceId: string, taskId: string | null, name: string, contents: Buffer) {
    return db.transaction().execute(async (trx) => {
      await this.requireWorkspace(trx, userId, workspaceId);
      if (taskId) await this.requireTask(trx, workspaceId, taskId, true);
      return trx.insertInto('project_task_files').values({ id: randomUUID(), name, contents,
        task_id: this.scope === 'project' ? taskId : null, assignment_id: this.scope === 'course' ? taskId : null,
        project_id: !taskId && this.scope === 'project' ? workspaceId : null,
        course_id: !taskId && this.scope === 'course' ? workspaceId : null,
        size_bytes: contents.byteLength, created_at: new Date().toISOString() }).returning(this.fileFields).executeTakeFirstOrThrow();
    });
  }

  async getFile(userId: string, workspaceId: string, fileId: string) {
    await this.requireWorkspace(db, userId, workspaceId);
    const file = await this.workspaceFiles(workspaceId).where('id', '=', fileId).select(['name', 'contents']).executeTakeFirst();
    if (!file) throw new ApplicationError('RESOURCE_ITEM_NOT_FOUND', 'Không tìm thấy tài liệu.');
    return file;
  }

  async deleteFile(userId: string, workspaceId: string, fileId: string) {
    await this.requireWorkspace(db, userId, workspaceId);
    const file = await db.deleteFrom('project_task_files').where('id', '=', fileId)
      .where('id', 'in', this.workspaceFiles(workspaceId).select('id')).returning('id').executeTakeFirst();
    if (!file) throw new ApplicationError('RESOURCE_ITEM_NOT_FOUND', 'Không tìm thấy tài liệu.');
  }
}
