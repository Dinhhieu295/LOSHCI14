import { z } from 'zod';

// Scope identifiers and structured values are edited through their own workflow.
const fieldsByResource: Record<string, readonly string[]> = {
  assignments: ['title', 'deadline', 'estimatedTime'],
  courses: ['name', 'code', 'instructor', 'credits'],
  exams: ['title', 'date', 'type', 'weight', 'prepProgress'],
  notes: ['title', 'content', 'date'],
  schedule: ['title', 'date', 'time', 'color'],
  'course-sessions': ['weekday', 'startTime', 'endTime', 'location', 'room', 'commuteMinutes'],
  'study-logs': ['date', 'durationMinutes', 'note'],
  projects: ['title', 'description', 'startDate', 'endDate'],
  'project-tasks': ['title', 'dueDate', 'estimate', 'assignee'],
  tasks: ['title', 'dueDate', 'estimate'],
  profile: ['fullName', 'dob', 'phone', 'location', 'bio'],
};

export const personalDraftFields = new Set(['title', 'estimate', 'category', 'fixedSlot', 'weeklySlots', 'commuteMinutes', 'dueDate']);
export const hasDraftFields = (resource: string) => resource === 'tasks' || Object.hasOwn(fieldsByResource, resource);

type ScalarSchema = {
  type?: string;
  format?: string;
  enum?: string[];
  anyOf?: ScalarSchema[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
};

function variantsOf(field: ScalarSchema): ScalarSchema[] {
  return field.anyOf?.flatMap(variantsOf) ?? [field];
}

export type DraftField = {
  key: string;
  kind: 'text' | 'date' | 'number' | 'select';
  required: boolean;
  nullable: boolean;
  options?: string[];
  optionLabels?: Record<string, string>;
  value?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  step?: number;
};

export function editableDraftFields(resource: string, schema: z.ZodType, updating: boolean, data: Record<string, unknown>): DraftField[] {
  const keys = fieldsByResource[resource];
  if (!keys) return [];
  const { properties, required } = z.toJSONSchema(schema, { io: 'input' }) as {
    properties?: Record<string, ScalarSchema>; required?: string[];
  };
  return keys.flatMap((key): DraftField[] => {
    const field = properties?.[key];
    if (!field || (updating && !Object.hasOwn(data, key))) return [];
    const variants = variantsOf(field);
    const scalar = variants.find((variant) => variant.type && variant.type !== 'null');
    if (!scalar) return [];
    const shared = { key, required: required?.includes(key) ?? false, nullable: variants.some((variant) => variant.type === 'null') };
    if (scalar.enum?.every((option) => typeof option === 'string')) {
      return [{ ...shared, kind: 'select', options: scalar.enum }];
    }
    if (scalar.type === 'number' || scalar.type === 'integer') {
      return [{ ...shared, kind: 'number', min: scalar.minimum, max: scalar.maximum, step: scalar.type === 'integer' ? 1 : undefined }];
    }
    if (scalar.type !== 'string') return [];
    const date = variants.some((variant) => variant.format === 'date');
    return [{ ...shared, kind: date ? 'date' : 'text', maxLength: scalar.maxLength }];
  });
}
