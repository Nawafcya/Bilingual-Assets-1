import { Router, type IRouter } from "express";
import { eq, and, gte, sql } from "drizzle-orm";
import { db, usageLogsTable, assetsTable, chatSessionsTable } from "@workspace/db";
import { GetUsageStatsQueryParams } from "@workspace/api-zod";
import { requireAuth, type AuthRequest } from "../lib/auth";

const router: IRouter = Router();

router.get("/usage/stats", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const parsed = GetUsageStatsQueryParams.safeParse(req.query);
  const period = parsed.success ? (parsed.data.period ?? "week") : "week";
  const userId = req.user!.userId;

  const periodDays: Record<string, number> = { day: 1, week: 7, month: 30 };
  const days = periodDays[period] ?? 7;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const logs = await db.select({
    date: sql<string>`DATE(${usageLogsTable.createdAt})`.as("date"),
    originalTokens: sql<number>`SUM(${usageLogsTable.originalTokens})`.as("original_tokens"),
    compressedTokens: sql<number>`SUM(${usageLogsTable.compressedTokens})`.as("compressed_tokens"),
    tokensSaved: sql<number>`SUM(${usageLogsTable.tokensSaved})`.as("tokens_saved"),
    estimatedCost: sql<number>`SUM(${usageLogsTable.estimatedCost})`.as("estimated_cost"),
    estimatedSavings: sql<number>`SUM(${usageLogsTable.estimatedSavings})`.as("estimated_savings"),
    requestCount: sql<number>`COUNT(*)`.as("request_count"),
  })
    .from(usageLogsTable)
    .where(and(
      eq(usageLogsTable.userId, userId),
      gte(usageLogsTable.createdAt, since),
    ))
    .groupBy(sql`DATE(${usageLogsTable.createdAt})`)
    .orderBy(sql`DATE(${usageLogsTable.createdAt})`);

  res.json({
    period,
    data: logs.map(l => ({
      date: l.date,
      originalTokens: Number(l.originalTokens) || 0,
      compressedTokens: Number(l.compressedTokens) || 0,
      tokensSaved: Number(l.tokensSaved) || 0,
      estimatedCost: Number(l.estimatedCost) || 0,
      estimatedSavings: Number(l.estimatedSavings) || 0,
      requestCount: Number(l.requestCount) || 0,
    })),
  });
});

router.get("/usage/summary", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const userId = req.user!.userId;

  const [summary] = await db.select({
    totalRequests: sql<number>`COUNT(*)`,
    totalOriginalTokens: sql<number>`SUM(${usageLogsTable.originalTokens})`,
    totalCompressedTokens: sql<number>`SUM(${usageLogsTable.compressedTokens})`,
    totalTokensSaved: sql<number>`SUM(${usageLogsTable.tokensSaved})`,
    averageCompressionRatio: sql<number>`AVG(${usageLogsTable.compressionRatio})`,
    totalCostSaved: sql<number>`SUM(${usageLogsTable.estimatedSavings})`,
    totalCost: sql<number>`SUM(${usageLogsTable.estimatedCost})`,
    topModel: sql<string>`MODE() WITHIN GROUP (ORDER BY ${usageLogsTable.model})`,
  }).from(usageLogsTable).where(eq(usageLogsTable.userId, userId));

  const [assetCount] = await db.select({ count: sql<number>`COUNT(*)` })
    .from(assetsTable).where(eq(assetsTable.userId, userId));

  const [sessionCount] = await db.select({ count: sql<number>`COUNT(*)` })
    .from(chatSessionsTable).where(eq(chatSessionsTable.userId, userId));

  res.json({
    totalRequests: Number(summary?.totalRequests) || 0,
    totalOriginalTokens: Number(summary?.totalOriginalTokens) || 0,
    totalCompressedTokens: Number(summary?.totalCompressedTokens) || 0,
    totalTokensSaved: Number(summary?.totalTokensSaved) || 0,
    averageCompressionRatio: Number(summary?.averageCompressionRatio) || 1,
    totalCostSaved: Number(summary?.totalCostSaved) || 0,
    totalCost: Number(summary?.totalCost) || 0,
    totalAssets: Number(assetCount?.count) || 0,
    totalSessions: Number(sessionCount?.count) || 0,
    topModel: summary?.topModel ?? "gpt-4o-mini",
  });
});

export default router;
