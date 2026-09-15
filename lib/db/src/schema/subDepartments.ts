import { pgTable, text, serial, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const subDepartmentsTable = pgTable("sub_departments", {
  id: serial("id").primaryKey(),
  department: text("department").notNull(), // matches usersTable.department, e.g. "Operation"
  name: text("name").notNull(),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertSubDepartmentSchema = createInsertSchema(subDepartmentsTable).omit({
  id: true,
  createdAt: true,
});

export type InsertSubDepartment = z.infer<typeof insertSubDepartmentSchema>;
export type SubDepartment = typeof subDepartmentsTable.$inferSelect;
