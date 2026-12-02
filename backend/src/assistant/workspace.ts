import { z } from 'zod';
import { ProjectResourcesRepository } from '../infrastructure/repositories/project-resources-repository.js';

export const workspaceKinds = ['project', 'course'] as const;
export type WorkspaceKind = typeof workspaceKinds[number];
export type AssistantAttachment = { name: string; contents: Buffer };
export const addDocumentSchema = z.strictObject({ taskId: z.uuid().optional() });
export const noFields = z.strictObject({});

export const interfaceChangeSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('theme'), dark: z.boolean() }),
  z.strictObject({ action: z.literal('reminders'), enabled: z.boolean() }),
  z.strictObject({ action: z.literal('open'), page: z.enum(['overview', 'projects', 'study', 'work', 'calendar', 'settings', 'profile']) }),
  z.strictObject({ action: z.enum(['password', 'sign-out', 'clear-chat']) }),
]);

export type AssistantClientAction = z.infer<typeof interfaceChangeSchema> | {
  action: 'download-file'; kind: WorkspaceKind; workspaceId: string; id: string; name: string;
};

export function assistantWorkspace(kind: WorkspaceKind) {
  const repository = new ProjectResourcesRepository(kind);
  const title = kind === 'course' ? 'môn học' : 'dự án';
  return { title, repository };
}
