import { CLIENT_REQUEST_REMINDER_STATUSES } from "@basewyse/db/schema";
import { z } from "zod";

export const Ref = z.object({ id: z.uuid(), name: z.string() });
export const RequestId = z.object({ id: z.uuid() });
export const RequestScope = z.object({ companyId: z.uuid(), projectId: z.uuid().nullish() });

export const Reminder = z.object({
  id: z.uuid(),
  status: z.enum(CLIENT_REQUEST_REMINDER_STATUSES),
  createdAt: z.date(),
  sentAt: z.date().nullable(),
});

export const PortalClientRequest = RequestId.extend({
  title: z.string(),
  description: z.string(),
  project: Ref.nullable(),
  dueOn: z.iso.date().nullable(),
  createdAt: z.date(),
  status: z.enum(["open", "resolved"]),
  resolvedAt: z.date().nullable(),
});

export const ClientRequest = PortalClientRequest.extend({
  company: Ref,
  contact: Ref,
  privateNotes: z.string(),
  canManage: z.boolean(),
  reminders: z.array(Reminder),
});
