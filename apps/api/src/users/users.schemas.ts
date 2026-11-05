import { z } from "zod";
import { STAFF_ROLES } from "../auth/roles";

export const LearnerFilter = z.enum(["all", "active7", "active30", "inactive30", "disabled"]);

export const LearnersQuery = z.object({
  q: z.string().trim().max(100).optional(),
  filter: LearnerFilter.default("all"),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const Uuid = z.string().uuid();

export const BlockBody = z.object({ reason: z.string().trim().max(300).optional() }).default({});

export const RoleBody = z.object({ role: z.enum(STAFF_ROLES) });

export const InviteBody = z.object({
  email: z.string().trim().email().max(254),
  display_name: z.string().trim().min(1, "Нужно имя").max(100),
  role: z.enum(STAFF_ROLES),
});

export const DeleteLearnerBody = z.object({ confirm_email: z.string().trim().max(254) });
