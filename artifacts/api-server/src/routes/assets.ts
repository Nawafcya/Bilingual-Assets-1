import { Router, type IRouter } from "express";
import { eq, and, ilike, or } from "drizzle-orm";
import { db, assetsTable } from "@workspace/db";
import { CreateAssetBody, UpdateAssetBody, GetAssetParams, UpdateAssetParams, DeleteAssetParams, ListAssetsQueryParams } from "@workspace/api-zod";
import { requireAuth, type AuthRequest } from "../lib/auth";

const router: IRouter = Router();

router.get("/assets", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const parsed = ListAssetsQueryParams.safeParse(req.query);
  const userId = req.user!.userId;
  const { search, type, lang } = parsed.success ? parsed.data : {};

  let query = db.select().from(assetsTable).where(eq(assetsTable.userId, userId)).$dynamic();

  if (type) {
    query = query.where(and(eq(assetsTable.userId, userId), eq(assetsTable.fileType, type as any)));
  }
  if (lang) {
    query = query.where(and(eq(assetsTable.userId, userId), eq(assetsTable.language, lang as any)));
  }
  if (search) {
    query = query.where(and(
      eq(assetsTable.userId, userId),
      or(
        ilike(assetsTable.titleAr, `%${search}%`),
        ilike(assetsTable.titleEn, `%${search}%`),
      )
    ));
  }

  const assets = await db.select().from(assetsTable).where(eq(assetsTable.userId, userId));

  res.json(assets.map(a => ({
    id: a.id,
    titleAr: a.titleAr,
    titleEn: a.titleEn,
    descriptionAr: a.descriptionAr,
    descriptionEn: a.descriptionEn,
    fileType: a.fileType,
    fileUrl: a.fileUrl,
    fileSize: a.fileSize,
    tags: a.tags,
    isConfidential: a.isConfidential,
    language: a.language,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  })));
});

router.post("/assets", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const parsed = CreateAssetBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: parsed.error.message });
    return;
  }

  const userId = req.user!.userId;
  const [asset] = await db.insert(assetsTable).values({
    userId,
    titleAr: parsed.data.titleAr,
    titleEn: parsed.data.titleEn,
    descriptionAr: parsed.data.descriptionAr ?? null,
    descriptionEn: parsed.data.descriptionEn ?? null,
    fileType: parsed.data.fileType as any,
    fileUrl: parsed.data.fileUrl ?? null,
    fileSize: parsed.data.fileSize ?? null,
    tags: parsed.data.tags ?? [],
    isConfidential: parsed.data.isConfidential ?? false,
    language: (parsed.data.language ?? "both") as any,
  }).returning();

  res.status(201).json({
    id: asset.id,
    titleAr: asset.titleAr,
    titleEn: asset.titleEn,
    descriptionAr: asset.descriptionAr,
    descriptionEn: asset.descriptionEn,
    fileType: asset.fileType,
    fileUrl: asset.fileUrl,
    fileSize: asset.fileSize,
    tags: asset.tags,
    isConfidential: asset.isConfidential,
    language: asset.language,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  });
});

router.get("/assets/:id", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = GetAssetParams.safeParse({ id: parseInt(raw, 10) });
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: parsed.error.message });
    return;
  }

  const userId = req.user!.userId;
  const [asset] = await db.select().from(assetsTable)
    .where(and(eq(assetsTable.id, parsed.data.id), eq(assetsTable.userId, userId)))
    .limit(1);

  if (!asset) {
    res.status(404).json({ error: "not_found", message: "Asset not found" });
    return;
  }

  res.json({
    id: asset.id,
    titleAr: asset.titleAr,
    titleEn: asset.titleEn,
    descriptionAr: asset.descriptionAr,
    descriptionEn: asset.descriptionEn,
    fileType: asset.fileType,
    fileUrl: asset.fileUrl,
    fileSize: asset.fileSize,
    tags: asset.tags,
    isConfidential: asset.isConfidential,
    language: asset.language,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  });
});

router.put("/assets/:id", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const paramsParsed = UpdateAssetParams.safeParse({ id: parseInt(rawId, 10) });
  if (!paramsParsed.success) {
    res.status(400).json({ error: "validation_error", message: paramsParsed.error.message });
    return;
  }

  const bodyParsed = UpdateAssetBody.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({ error: "validation_error", message: bodyParsed.error.message });
    return;
  }

  const userId = req.user!.userId;
  const updateData: Record<string, unknown> = {};
  if (bodyParsed.data.titleAr !== undefined) updateData.titleAr = bodyParsed.data.titleAr;
  if (bodyParsed.data.titleEn !== undefined) updateData.titleEn = bodyParsed.data.titleEn;
  if (bodyParsed.data.descriptionAr !== undefined) updateData.descriptionAr = bodyParsed.data.descriptionAr;
  if (bodyParsed.data.descriptionEn !== undefined) updateData.descriptionEn = bodyParsed.data.descriptionEn;
  if (bodyParsed.data.tags !== undefined) updateData.tags = bodyParsed.data.tags;
  if (bodyParsed.data.isConfidential !== undefined) updateData.isConfidential = bodyParsed.data.isConfidential;
  if (bodyParsed.data.language !== undefined) updateData.language = bodyParsed.data.language;

  const [asset] = await db.update(assetsTable)
    .set(updateData as any)
    .where(and(eq(assetsTable.id, paramsParsed.data.id), eq(assetsTable.userId, userId)))
    .returning();

  if (!asset) {
    res.status(404).json({ error: "not_found", message: "Asset not found" });
    return;
  }

  res.json({
    id: asset.id,
    titleAr: asset.titleAr,
    titleEn: asset.titleEn,
    descriptionAr: asset.descriptionAr,
    descriptionEn: asset.descriptionEn,
    fileType: asset.fileType,
    fileUrl: asset.fileUrl,
    fileSize: asset.fileSize,
    tags: asset.tags,
    isConfidential: asset.isConfidential,
    language: asset.language,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
  });
});

router.delete("/assets/:id", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const raw = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const parsed = DeleteAssetParams.safeParse({ id: parseInt(raw, 10) });
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: parsed.error.message });
    return;
  }

  const userId = req.user!.userId;
  await db.delete(assetsTable)
    .where(and(eq(assetsTable.id, parsed.data.id), eq(assetsTable.userId, userId)));

  res.sendStatus(204);
});

export default router;
