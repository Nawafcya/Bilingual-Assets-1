import { Router, type IRouter } from "express";
import { eq, and, desc, sql } from "drizzle-orm";
import { db, chatSessionsTable, chatMessagesTable, usageLogsTable } from "@workspace/db";
import { SendChatBody, GetChatSessionParams, CompressChatBody } from "@workspace/api-zod";
import { requireAuth, type AuthRequest } from "../lib/auth";
import { sendChatWithRLM, compressMessages, listModelCapabilities, type Message } from "../lib/rlm";

const router: IRouter = Router();

router.get("/routing/models", requireAuth, async (_req: AuthRequest, res): Promise<void> => {
  res.json(listModelCapabilities());
});

router.post("/chat/compress", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const parsed = CompressChatBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: parsed.error.message });
    return;
  }
  try {
    const result = await compressMessages(
      parsed.data.messages as Message[],
      parsed.data.enableRedaction ?? true,
    );
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Compression failed";
    res.status(502).json({ error: "compression_failed", message });
  }
});

router.post("/chat/send", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const parsed = SendChatBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: parsed.error.message });
    return;
  }

  const { sessionId, message, language, model, enableCompression, enableRedaction } = parsed.data;
  const userId = req.user!.userId;
  const requestedModel = model ?? "auto";

  let sessionIdToUse = sessionId ?? null;
  let existingMessages: Array<{ role: string; content: string }> = [];

  if (sessionIdToUse) {
    const [session] = await db.select().from(chatSessionsTable)
      .where(and(eq(chatSessionsTable.id, sessionIdToUse), eq(chatSessionsTable.userId, userId)))
      .limit(1);
    if (!session) {
      res.status(404).json({ error: "not_found", message: "Session not found" });
      return;
    }
    existingMessages = await db.select({
      role: chatMessagesTable.role,
      content: chatMessagesTable.content,
    }).from(chatMessagesTable)
      .where(eq(chatMessagesTable.sessionId, sessionIdToUse))
      .orderBy(chatMessagesTable.createdAt);
  } else {
    const [newSession] = await db.insert(chatSessionsTable).values({
      userId,
      title: message.slice(0, 50),
      model: requestedModel,
    }).returning();
    sessionIdToUse = newSession.id;
  }

  let result;
  try {
    result = await sendChatWithRLM({
      messages: existingMessages
        .filter((m): m is { role: "user" | "assistant"; content: string } => m.role === "user" || m.role === "assistant")
        .map(m => ({ role: m.role, content: m.content })),
      newMessage: message,
      model: requestedModel,
      language: language ?? "ar",
      enableCompression: enableCompression ?? true,
      enableRedaction: enableRedaction ?? true,
      userId: String(userId),
    });
  } catch (err) {
    if (err instanceof Error && err.name === "BudgetExceededError") {
      res.status(429).json({ error: "budget_exceeded", message: err.message });
      return;
    }
    const errMessage = err instanceof Error ? err.message : "AI provider call failed";
    res.status(502).json({ error: "ai_provider_failed", message: errMessage });
    return;
  }

  const tokensSaved = Math.max(0, result.originalTokens - result.compressedTokens);

  await db.insert(chatMessagesTable).values([
    {
      sessionId: sessionIdToUse,
      role: "user",
      content: message,
      originalTokens: result.originalTokens,
      compressedTokens: result.compressedTokens,
      compressionRatio: result.compressionRatio,
      redactedItems: result.redactedItems,
    },
    {
      sessionId: sessionIdToUse,
      role: "assistant",
      content: result.response,
      originalTokens: result.responseTokens,
      compressedTokens: result.responseTokens,
      compressionRatio: 1,
      redactedItems: [],
    },
  ]);

  await db.update(chatSessionsTable)
    .set({
      lastMessageAt: new Date(),
      messageCount: sql`${chatSessionsTable.messageCount} + 2`,
      totalTokensSaved: sql`${chatSessionsTable.totalTokensSaved} + ${tokensSaved}`,
      model: result.routedTo,
    })
    .where(eq(chatSessionsTable.id, sessionIdToUse));

  await db.insert(usageLogsTable).values({
    userId,
    model: result.routedTo,
    originalTokens: result.originalTokens,
    compressedTokens: result.compressedTokens,
    responseTokens: result.responseTokens,
    tokensSaved,
    compressionRatio: result.compressionRatio,
    estimatedCost: 0,
    estimatedSavings: result.estimatedCostSaved,
  });

  res.json({
    sessionId: sessionIdToUse,
    message: result.response,
    model: requestedModel,
    routedTo: result.routedTo,
    routingReason: result.routingReason,
    originalTokens: result.originalTokens,
    compressedTokens: result.compressedTokens,
    responseTokens: result.responseTokens,
    compressionRatio: result.compressionRatio,
    estimatedCostSaved: result.estimatedCostSaved,
    speedupFactor: result.speedupFactor,
    redactedItems: result.redactedItems,
    language: language ?? "ar",
    quantumCandidates: result.quantumCandidates,
    cacheHit: result.cacheHit,
    optimizations: result.optimizations,
    templateHit: result.templateHit,
    compressionLevel: result.compressionLevel,
    budgetUtilizationPct: result.budgetUtilizationPct,
  });
});

router.get("/chat/sessions", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const userId = req.user!.userId;
  const sessions = await db.select().from(chatSessionsTable)
    .where(eq(chatSessionsTable.userId, userId))
    .orderBy(desc(chatSessionsTable.createdAt));

  res.json(sessions.map(s => ({
    id: s.id,
    title: s.title,
    messageCount: s.messageCount,
    totalTokensSaved: s.totalTokensSaved,
    model: s.model,
    lastMessageAt: s.lastMessageAt,
    createdAt: s.createdAt,
  })));
});

router.get("/chat/sessions/:sessionId", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const rawId = Array.isArray(req.params.sessionId) ? req.params.sessionId[0] : req.params.sessionId;
  const parsed = GetChatSessionParams.safeParse({ sessionId: rawId });
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: parsed.error.message });
    return;
  }

  const userId = req.user!.userId;
  const [session] = await db.select().from(chatSessionsTable)
    .where(and(eq(chatSessionsTable.id, parsed.data.sessionId), eq(chatSessionsTable.userId, userId)))
    .limit(1);

  if (!session) {
    res.status(404).json({ error: "not_found", message: "Session not found" });
    return;
  }

  const messages = await db.select().from(chatMessagesTable)
    .where(eq(chatMessagesTable.sessionId, session.id))
    .orderBy(chatMessagesTable.createdAt);

  res.json({
    session: {
      id: session.id,
      title: session.title,
      messageCount: session.messageCount,
      totalTokensSaved: session.totalTokensSaved,
      model: session.model,
      lastMessageAt: session.lastMessageAt,
      createdAt: session.createdAt,
    },
    messages: messages.map(m => ({
      id: m.id,
      role: m.role,
      content: m.content,
      originalTokens: m.originalTokens,
      compressedTokens: m.compressedTokens,
      compressionRatio: m.compressionRatio,
      redactedItems: m.redactedItems,
      createdAt: m.createdAt,
    })),
  });
});

export default router;
