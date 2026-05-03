import { Router, type IRouter } from "express";
import { eq, and, ilike, or } from "drizzle-orm";
import { db, assetsTable } from "@workspace/db";
import { CreateAssetBody, UpdateAssetBody, GetAssetParams, UpdateAssetParams, DeleteAssetParams, ListAssetsQueryParams } from "@workspace/api-zod";
import { requireAuth, type AuthRequest } from "../lib/auth";

type FileType = "pdf" | "docx" | "image" | "text" | "other";
type AssetLang = "ar" | "en" | "both";

const router: IRouter = Router();

router.get("/assets", requireAuth, async (req: AuthRequest, res): Promise<void> => {
  const parsed = ListAssetsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "validation_error", message: parsed.error.message });
    return;
  }
  const userId = req.user!.userId;
  const { search, type, lang } = parsed.data;

  const conditions = [eq(assetsTable.userId, userId)];
  if (type) conditions.push(eq(assetsTable.fileType, type as FileType));
  if (lang) conditions.push(eq(assetsTable.language, lang as AssetLang));
  if (search) {
    const searchOr = or(
      ilike(assetsTable.titleAr, `%${search}%`),
      ilike(assetsTable.titleEn, `%${search}%`),
    );
    if (searchOr) conditions.push(searchOr);
  }

  const assets = await db.select().from(assetsTable).where(and(...conditions));
  res.json(assets);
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
    fileType: parsed.data.fileType as FileType,
    fileUrl: parsed.data.fileUrl ?? null,
    fileSize: parsed.data.fileSize ?? null,
    tags: parsed.data.tags ?? [],
    isConfidential: parsed.data.isConfidential ?? false,
    language: (parsed.data.language ?? "both") as AssetLang,
  }).returning();

  res.status(201).json(asset);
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

  res.json(asset);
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
  const data = bodyParsed.data;
  const updateData: Partial<typeof assetsTable.$inferInsert> = {};
  if (data.titleAr !== undefined) updateData.titleAr = data.titleAr;
  if (data.titleEn !== undefined) updateData.titleEn = data.titleEn;
  if (data.descriptionAr !== undefined) updateData.descriptionAr = data.descriptionAr;
  if (data.descriptionEn !== undefined) updateData.descriptionEn = data.descriptionEn;
  if (data.tags !== undefined) updateData.tags = data.tags;
  if (data.isConfidential !== undefined) updateData.isConfidential = data.isConfidential;
  if (data.language !== undefined) updateData.language = data.language as AssetLang;

  const [asset] = await db.update(assetsTable)
    .set(updateData)
    .where(and(eq(assetsTable.id, paramsParsed.data.id), eq(assetsTable.userId, userId)))
    .returning();

  if (!asset) {
    res.status(404).json({ error: "not_found", message: "Asset not found" });
    return;
  }

  res.json(asset);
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
