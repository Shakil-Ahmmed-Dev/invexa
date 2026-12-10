import { z } from "zod";
import { paginationQuery } from "@/server/pagination";

export const GlobalRoleSchema = z.enum([
  "OWNER",
  "ADMIN",
  "STORE_MANAGER",
  "VIEWER",
]);

export const UserDto = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    role: GlobalRoleSchema,
    mustChangePassword: z.boolean(),
    emailVerified: z.boolean(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "User" });

export const UserPage = z
  .object({
    data: z.array(UserDto),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "UserPage" });

export const UserListQuery = z
  .object({
    ...paginationQuery,
    q: z.string().trim().min(1).max(200).optional(),
    role: GlobalRoleSchema.optional(),
  })
  .strict();

export const UserCreate = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().toLowerCase().max(255).pipe(z.email()),
    password: z.string().min(8).max(128),
    role: GlobalRoleSchema.default("VIEWER"),
    mustChangePassword: z.boolean().default(true),
  })
  .strict()
  .meta({ id: "UserCreate" });

export const UserUpdate = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    role: GlobalRoleSchema.optional(),
    mustChangePassword: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.name !== undefined ||
      data.role !== undefined ||
      data.mustChangePassword !== undefined,
    { message: "At least one field must be provided." },
  )
  .meta({ id: "UserUpdate" });

export type UserDtoShape = z.infer<typeof UserDto>;
export type UserCreateInput = z.infer<typeof UserCreate>;
export type UserUpdateInput = z.infer<typeof UserUpdate>;
export type UserListQueryInput = z.infer<typeof UserListQuery>;
