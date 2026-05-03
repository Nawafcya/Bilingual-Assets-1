import { pgTable, text, serial, timestamp, integer, boolean, pgEnum } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const fileTypeEnum = pgEnum("file_type", ["pdf", "docx", "image", "text", "other"]);
export const assetLanguageEnum = pgEnum("asset_language", ["ar", "en", "both"]);

export const assetsTable = pgTable("assets", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  titleAr: text("title_ar").notNull(),
  titleEn: text("title_en").notNull(),
  descriptionAr: text("description_ar"),
  descriptionEn: text("description_en"),
  fileType: fileTypeEnum("file_type").notNull().default("other"),
  fileUrl: text("file_url"),
  fileSize: integer("file_size"),
  tags: text("tags").array().notNull().default([]),
  isConfidential: boolean("is_confidential").notNull().default(false),
  language: assetLanguageEnum("language").notNull().default("both"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export const insertAssetSchema = createInsertSchema(assetsTable).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertAsset = z.infer<typeof insertAssetSchema>;
export type Asset = typeof assetsTable.$inferSelect;
