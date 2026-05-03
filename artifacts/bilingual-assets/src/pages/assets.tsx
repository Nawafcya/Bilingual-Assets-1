import { useState } from "react";
import { useLanguage } from "@/hooks/use-language";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useListAssets, getListAssetsQueryKey, ListAssetsType, ListAssetsLang, useDeleteAsset } from "@workspace/api-client-react";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2, Plus, Search, FileText, Image as ImageIcon, File, FileArchive, Settings, Edit, Trash2 } from "lucide-react";
import { useLocation } from "wouter";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";

export default function Assets() {
  const { t, dir } = useLanguage();
  const [, setLocation] = useLocation();
  const queryClient = useQueryClient();
  
  const [search, setSearch] = useState("");
  const [type, setType] = useState<ListAssetsType | "all">("all");
  const [lang, setLang] = useState<ListAssetsLang | "all">("all");

  const queryParams: { search?: string; type?: ListAssetsType; lang?: ListAssetsLang } = {};
  if (search) queryParams.search = search;
  if (type !== "all") queryParams.type = type;
  if (lang !== "all") queryParams.lang = lang;

  const { data: assets, isLoading } = useListAssets(queryParams, {
    query: { queryKey: getListAssetsQueryKey(queryParams) }
  });

  const deleteMutation = useDeleteAsset();

  const handleDelete = (id: number) => {
    if (confirm("Are you sure you want to delete this asset?")) {
      deleteMutation.mutate({ id }, {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getListAssetsQueryKey() });
        }
      });
    }
  };

  const getFileIcon = (fileType: string) => {
    switch (fileType) {
      case "pdf": return <FileText className="h-8 w-8 text-red-500" />;
      case "docx": return <FileText className="h-8 w-8 text-blue-500" />;
      case "image": return <ImageIcon className="h-8 w-8 text-green-500" />;
      default: return <File className="h-8 w-8 text-muted-foreground" />;
    }
  };

  const isRtl = dir === "rtl";

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("assetsList")}</h1>
          <p className="text-muted-foreground">Manage your bilingual knowledge base</p>
        </div>
        <Button onClick={() => setLocation("/assets/new")} data-testid="btn-add-asset">
          <Plus className="mr-2 h-4 w-4" />
          {t("addAsset")}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-4 bg-card/50 p-4 rounded-lg border backdrop-blur-sm shadow-sm">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input 
            placeholder={t("searchAssets")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9 bg-background"
            data-testid="input-search-assets"
          />
        </div>
        <Select value={type} onValueChange={(v: string) => setType(v as ListAssetsType | "all")}>
          <SelectTrigger className="w-full sm:w-[180px] bg-background">
            <SelectValue placeholder={t("allTypes")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("allTypes")}</SelectItem>
            <SelectItem value="pdf">PDF</SelectItem>
            <SelectItem value="docx">Word (DOCX)</SelectItem>
            <SelectItem value="text">Text</SelectItem>
            <SelectItem value="image">Image</SelectItem>
          </SelectContent>
        </Select>
        <Select value={lang} onValueChange={(v: string) => setLang(v as ListAssetsLang | "all")}>
          <SelectTrigger className="w-full sm:w-[180px] bg-background">
            <SelectValue placeholder={t("allLanguages")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("allLanguages")}</SelectItem>
            <SelectItem value="en">English Only</SelectItem>
            <SelectItem value="ar">Arabic Only</SelectItem>
            <SelectItem value="both">Bilingual (Both)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <Card key={i} className="overflow-hidden">
              <CardHeader className="pb-2 flex flex-row justify-between items-start">
                <Skeleton className="h-10 w-10 rounded-md" />
                <Skeleton className="h-5 w-16" />
              </CardHeader>
              <CardContent className="space-y-2">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
              </CardContent>
              <CardFooter className="pt-4 border-t">
                <Skeleton className="h-8 w-full" />
              </CardFooter>
            </Card>
          ))}
        </div>
      ) : assets?.length ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {assets.map(asset => (
            <Card key={asset.id} className="group overflow-hidden flex flex-col bg-card/80 backdrop-blur-sm hover:shadow-md transition-shadow border-primary/10">
              <CardHeader className="pb-2 flex flex-row justify-between items-start">
                <div className="p-2 bg-muted rounded-md shrink-0">
                  {getFileIcon(asset.fileType)}
                </div>
                <div className="flex gap-2">
                  {asset.isConfidential && (
                    <Badge variant="destructive" className="bg-destructive/20 text-destructive hover:bg-destructive/30 text-[10px]">
                      Confidential
                    </Badge>
                  )}
                  <Badge variant="outline" className="text-[10px] uppercase font-mono">
                    {asset.language}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="flex-1 space-y-2">
                <h3 className="font-semibold line-clamp-1 group-hover:text-primary transition-colors">
                  {isRtl ? (asset.titleAr || asset.titleEn) : (asset.titleEn || asset.titleAr)}
                </h3>
                <p className="text-sm text-muted-foreground line-clamp-2 min-h-[2.5rem]">
                  {isRtl ? (asset.descriptionAr || asset.descriptionEn) : (asset.descriptionEn || asset.descriptionAr)}
                </p>
                {asset.tags && asset.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-3">
                    {asset.tags.slice(0, 3).map(tag => (
                      <Badge key={tag} variant="secondary" className="text-[10px] font-normal px-1.5 py-0">
                        {tag}
                      </Badge>
                    ))}
                    {asset.tags.length > 3 && (
                      <Badge variant="secondary" className="text-[10px] font-normal px-1.5 py-0">
                        +{asset.tags.length - 3}
                      </Badge>
                    )}
                  </div>
                )}
              </CardContent>
              <CardFooter className="p-0 border-t bg-muted/20">
                <div className="grid grid-cols-2 w-full divide-x rtl:divide-x-reverse">
                  <Button 
                    variant="ghost" 
                    className="rounded-none h-12 text-muted-foreground hover:text-primary hover:bg-primary/5"
                    onClick={() => setLocation(`/assets/${asset.id}`)}
                    data-testid={`btn-edit-asset-${asset.id}`}
                  >
                    <Edit className="h-4 w-4 mr-2" />
                    {t("edit")}
                  </Button>
                  <Button 
                    variant="ghost" 
                    className="rounded-none h-12 text-muted-foreground hover:text-destructive hover:bg-destructive/5"
                    onClick={() => handleDelete(asset.id)}
                    disabled={deleteMutation.isPending}
                    data-testid={`btn-delete-asset-${asset.id}`}
                  >
                    {deleteMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4 mr-2" />}
                    {t("delete")}
                  </Button>
                </div>
              </CardFooter>
            </Card>
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-20 text-center bg-card/30 rounded-lg border border-dashed">
          <FileArchive className="h-12 w-12 text-muted-foreground/50 mb-4" />
          <h3 className="text-lg font-medium">No assets found</h3>
          <p className="text-muted-foreground max-w-sm mt-1 mb-6">
            Upload documents to build your bilingual knowledge base. They will be used to ground the AI responses.
          </p>
          <Button onClick={() => setLocation("/assets/new")}>
            <Plus className="mr-2 h-4 w-4" />
            {t("addAsset")}
          </Button>
        </div>
      )}
    </div>
  );
}
