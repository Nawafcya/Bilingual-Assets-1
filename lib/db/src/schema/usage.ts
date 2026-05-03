import { pgTable, serial, timestamp, integer, real, text } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const usageLogsTable = pgTable("usage_logs", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  model: text("model").notNull(),
  originalTokens: integer("original_tokens").notNull().default(0),
  compressedTokens: integer("compressed_tokens").notNull().default(0),
  responseTokens: integer("response_tokens").notNull().default(0),
  tokensSaved: integer("tokens_saved").notNull().default(0),
  compressionRatio: real("compression_ratio").notNull().default(1),
  estimatedCost: real("estimated_cost").notNull().default(0),
  estimatedSavings: real("estimated_savings").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const insertUsageLogSchema = createInsertSchema(usageLogsTable).omit({ id: true, createdAt: true });
export type InsertUsageLog = z.infer<typeof insertUsageLogSchema>;
export type UsageLog = typeof usageLogsTable.$inferSelect;
