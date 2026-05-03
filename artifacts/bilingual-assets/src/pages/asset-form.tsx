import { useState, useEffect } from "react";
import { useLocation, useParams } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { 
  useCreateAsset, 
  useUpdateAsset, 
  useGetAsset, 
  getGetAssetQueryKey,
  CreateAssetBodyFileType,
  CreateAssetBodyLanguage
} from "@workspace/api-client-react";
import { useLanguage } from "@/hooks/use-language";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardFooter } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, ArrowLeft, Save, FileType2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

const assetSchema = z.object({
  titleAr: z.string().min(1, "Arabic title is required"),
  titleEn: z.string().min(1, "English title is required"),
  descriptionAr: z.string().optional(),
  descriptionEn: z.string().optional(),
  fileType: z.enum(["pdf", "docx", "image", "text", "other"]),
  language: z.enum(["en", "ar", "both"]),
  isConfidential: z.boolean().default(false),
  tags: z.string().optional(), // Comma separated for form, array for API
});

type AssetForm = z.infer<typeof assetSchema>;

export default function AssetFormPage() {
  const { id } = useParams();
  const isEdit = id && id !== "new";
  const assetId = isEdit ? parseInt(id, 10) : undefined;
  
  const [, setLocation] = useLocation();
  const { t, dir } = useLanguage();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: asset, isLoading: isAssetLoading } = useGetAsset(
    assetId as number,
    { query: { enabled: !!assetId, queryKey: getGetAssetQueryKey(assetId as number) } }
  );

  const form = useForm<AssetForm>({
    resolver: zodResolver(assetSchema),
    defaultValues: {
      titleAr: "",
      titleEn: "",
      descriptionAr: "",
      descriptionEn: "",
      fileType: "pdf",
      language: "both",
      isConfidential: false,
      tags: "",
    },
  });

  useEffect(() => {
    if (asset && isEdit) {
      form.reset({
        titleAr: asset.titleAr,
        titleEn: asset.titleEn,
        descriptionAr: asset.descriptionAr || "",
        descriptionEn: asset.descriptionEn || "",
        fileType: asset.fileType as AssetForm["fileType"],
        language: asset.language as AssetForm["language"],
        isConfidential: asset.isConfidential,
        tags: asset.tags?.join(", ") || "",
      });
    }
  }, [asset, isEdit, form]);

  const createMutation = useCreateAsset();
  const updateMutation = useUpdateAsset();

  const onSubmit = (data: AssetForm) => {
    const tagsArray = data.tags ? data.tags.split(",").map(t => t.trim()).filter(Boolean) : [];
    
    if (isEdit && assetId) {
      updateMutation.mutate({
        id: assetId,
        data: {
          titleAr: data.titleAr,
          titleEn: data.titleEn,
          descriptionAr: data.descriptionAr,
          descriptionEn: data.descriptionEn,
          isConfidential: data.isConfidential,
          language: data.language,
          tags: tagsArray,
        }
      }, {
        onSuccess: () => {
          toast({ title: "Asset updated successfully" });
          queryClient.invalidateQueries({ queryKey: getGetAssetQueryKey(assetId) });
          setLocation("/assets");
        },
        onError: (err: Error) => {
          toast({ title: "Failed to update asset", description: err.message, variant: "destructive" });
        }
      });
    } else {
      createMutation.mutate({
        data: {
          titleAr: data.titleAr,
          titleEn: data.titleEn,
          descriptionAr: data.descriptionAr,
          descriptionEn: data.descriptionEn,
          fileType: data.fileType,
          language: data.language,
          isConfidential: data.isConfidential,
          tags: tagsArray,
        }
      }, {
        onSuccess: () => {
          toast({ title: "Asset created successfully" });
          setLocation("/assets");
        },
        onError: (err: Error) => {
          toast({ title: "Failed to create asset", description: err.message, variant: "destructive" });
        }
      });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  if (isEdit && isAssetLoading) {
    return (
      <div className="flex h-[calc(100vh-64px)] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const isRtl = dir === "rtl";

  return (
    <div className="p-6 md:p-8 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => setLocation("/assets")} className="shrink-0 rounded-full">
          <ArrowLeft className={`h-5 w-5 ${isRtl ? 'rotate-180' : ''}`} />
        </Button>
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{isEdit ? t("edit") : t("addAsset")}</h1>
          <p className="text-muted-foreground">Add documents to ground AI responses in your domain.</p>
        </div>
      </div>

      <form onSubmit={form.handleSubmit(onSubmit)}>
        <Card className="bg-card/50 backdrop-blur-sm border-primary/10 shadow-lg">
          <CardHeader>
            <CardTitle>Asset Details</CardTitle>
            <CardDescription>Bilingual metadata ensures correct retrieval in both languages.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-8">
            <div className="grid md:grid-cols-2 gap-6">
              {/* English Side */}
              <div className="space-y-4 p-4 bg-muted/30 rounded-lg border border-border/50">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-6 h-6 rounded bg-primary/10 text-primary flex items-center justify-center text-xs font-bold">EN</div>
                  <h3 className="font-medium">English Metadata</h3>
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="titleEn">{t("titleEn")} *</Label>
                  <Input 
                    id="titleEn" 
                    {...form.register("titleEn")} 
                    className="bg-background"
                    data-testid="input-title-en"
                  />
                  {form.formState.errors.titleEn && (
                    <p className="text-sm text-destructive">{form.formState.errors.titleEn.message}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="descriptionEn">{t("descEn")}</Label>
                  <Textarea 
                    id="descriptionEn" 
                    {...form.register("descriptionEn")} 
                    className="bg-background min-h-[100px]"
                    data-testid="input-desc-en"
                  />
                </div>
              </div>

              {/* Arabic Side */}
              <div className="space-y-4 p-4 bg-muted/30 rounded-lg border border-border/50" dir="rtl">
                <div className="flex items-center gap-2 mb-2">
                  <div className="w-6 h-6 rounded bg-primary/10 text-primary flex items-center justify-center text-xs font-bold font-sans">AR</div>
                  <h3 className="font-medium">البيانات الوصفية العربية</h3>
                </div>
                
                <div className="space-y-2">
                  <Label htmlFor="titleAr">العنوان *</Label>
                  <Input 
                    id="titleAr" 
                    {...form.register("titleAr")} 
                    className="bg-background font-arabic"
                    data-testid="input-title-ar"
                  />
                  {form.formState.errors.titleAr && (
                    <p className="text-sm text-destructive">{form.formState.errors.titleAr.message}</p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="descriptionAr">الوصف</Label>
                  <Textarea 
                    id="descriptionAr" 
                    {...form.register("descriptionAr")} 
                    className="bg-background min-h-[100px] font-arabic"
                    data-testid="input-desc-ar"
                  />
                </div>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-6 pt-4 border-t">
              <div className="space-y-2">
                <Label>{t("fileType")}</Label>
                <Select 
                  disabled={!!isEdit} 
                  onValueChange={(v: string) => form.setValue("fileType", v as AssetForm["fileType"])} 
                  defaultValue={form.getValues("fileType")}
                >
                  <SelectTrigger className="bg-background">
                    <SelectValue placeholder="Select type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pdf">PDF Document</SelectItem>
                    <SelectItem value="docx">Word Document (DOCX)</SelectItem>
                    <SelectItem value="text">Plain Text</SelectItem>
                    <SelectItem value="image">Image</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
                {isEdit && <p className="text-xs text-muted-foreground">File type cannot be changed after creation.</p>}
              </div>

              <div className="space-y-2">
                <Label>Content Language</Label>
                <Select 
                  onValueChange={(v: string) => form.setValue("language", v as AssetForm["language"])} 
                  defaultValue={form.getValues("language")}
                >
                  <SelectTrigger className="bg-background">
                    <SelectValue placeholder="Select language" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="both">Bilingual (Both)</SelectItem>
                    <SelectItem value="en">English Only</SelectItem>
                    <SelectItem value="ar">Arabic Only</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="tags">{t("tags")}</Label>
                <Input 
                  id="tags" 
                  placeholder="e.g. policy, internal, 2024" 
                  {...form.register("tags")} 
                  className="bg-background"
                />
                <p className="text-xs text-muted-foreground">Comma separated values</p>
              </div>

              <div className="flex items-center space-x-4 space-x-reverse pt-8">
                <Switch 
                  id="isConfidential" 
                  checked={form.watch("isConfidential")} 
                  onCheckedChange={(v) => form.setValue("isConfidential", v)}
                />
                <div className="space-y-0.5">
                  <Label htmlFor="isConfidential" className="text-base text-destructive font-medium cursor-pointer">Mark as Confidential</Label>
                  <p className="text-sm text-muted-foreground">Requires strict RLM redaction before AI processing.</p>
                </div>
              </div>
            </div>
          </CardContent>
          <CardFooter className="border-t p-6 bg-muted/10 justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => setLocation("/assets")}>
              {t("cancel")}
            </Button>
            <Button type="submit" disabled={isPending} data-testid="btn-submit-asset">
              {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
              {t("save")}
            </Button>
          </CardFooter>
        </Card>
      </form>
    </div>
  );
}
