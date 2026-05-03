import { useState } from "react";
import { useLocation } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useRegister, RegisterBodyLanguage } from "@workspace/api-client-react";
import { useAuth } from "@/hooks/use-auth";
import { useLanguage } from "@/hooks/use-language";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ShieldAlert, Loader2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  organizationName: z.string().min(2),
  language: z.enum([RegisterBodyLanguage.en, RegisterBodyLanguage.ar]),
});

type RegisterForm = z.infer<typeof registerSchema>;

export default function Register() {
  const [, setLocation] = useLocation();
  const { login } = useAuth();
  const { t, setLanguage } = useLanguage();
  const [error, setError] = useState<string | null>(null);

  const form = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      email: "",
      password: "",
      organizationName: "",
      language: RegisterBodyLanguage.en,
    },
  });

  const registerMutation = useRegister();

  const onSubmit = (data: RegisterForm) => {
    setError(null);
    registerMutation.mutate(
      { data },
      {
        onSuccess: (res) => {
          login(res.token);
          setLanguage(data.language);
          setLocation("/");
        },
        onError: (err) => {
          setError(err.message || t("error"));
        },
      }
    );
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-md space-y-8">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-primary text-primary-foreground flex items-center justify-center text-xl font-bold mx-auto mb-4 shadow-lg">
            BA
          </div>
          <h1 className="text-3xl font-bold tracking-tight">Bilingual Assets</h1>
        </div>

        <Card className="border-border/50 shadow-xl shadow-black/5 bg-background/60 backdrop-blur-xl">
          <CardHeader className="space-y-1">
            <CardTitle className="text-2xl">{t("createAccount")}</CardTitle>
            <CardDescription>Setup your organization workspace</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              {error && (
                <Alert variant="destructive" className="bg-destructive/10 text-destructive border-none">
                  <ShieldAlert className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              
              <div className="space-y-2">
                <Label htmlFor="organizationName">{t("organizationName")}</Label>
                <Input
                  id="organizationName"
                  placeholder="Ministry of AI"
                  className="bg-background"
                  {...form.register("organizationName")}
                  data-testid="input-org-name"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">{t("email")}</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="admin@gov.ae"
                  className="bg-background"
                  {...form.register("email")}
                  data-testid="input-email"
                />
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="password">{t("password")}</Label>
                <Input
                  id="password"
                  type="password"
                  className="bg-background"
                  {...form.register("password")}
                  data-testid="input-password"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="language">Primary Language</Label>
                <Select 
                  onValueChange={(val: string) => form.setValue("language", val as "ar" | "en")} 
                  defaultValue={form.getValues("language")}
                >
                  <SelectTrigger className="bg-background">
                    <SelectValue placeholder="Select language" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={RegisterBodyLanguage.en}>English</SelectItem>
                    <SelectItem value={RegisterBodyLanguage.ar}>العربية (Arabic)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              
              <Button 
                type="submit" 
                className="w-full font-medium mt-6" 
                disabled={registerMutation.isPending}
                data-testid="button-submit-register"
              >
                {registerMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                {t("register")}
              </Button>
            </form>
          </CardContent>
          <CardFooter className="justify-center border-t p-4 text-sm text-muted-foreground">
            <span className="me-1">{t("haveAccount")}</span>
            <Button variant="link" className="p-0 h-auto font-semibold" onClick={() => setLocation("/login")}>
              {t("signIn")}
            </Button>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
