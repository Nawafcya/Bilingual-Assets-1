import { Switch, Route, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { LanguageProvider, useLanguage } from "@/hooks/use-language";
import NotFound from "@/pages/not-found";
import Login from "@/pages/login";
import Register from "@/pages/register";
import Dashboard from "@/pages/dashboard";
import Chat from "@/pages/chat";
import Assets from "@/pages/assets";
import AssetForm from "@/pages/asset-form";
import { Moon, Sun, Languages, LayoutDashboard, MessageSquare, Library, LogOut, Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { useGetMe, getGetMeQueryKey } from "@workspace/api-client-react";

// Mock ThemeProvider
function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState("light");
  
  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(theme);
  }, [theme]);

  return (
    <div data-theme={theme} className="min-h-screen bg-background text-foreground flex flex-col">
      {children}
    </div>
  );
}

// Custom hook to replace next-themes for this simple setup
function useCustomTheme() {
  const [theme, setTheme] = useState(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("theme") || "light";
    }
    return "light";
  });

  const setThemeAndStore = (newTheme: string) => {
    setTheme(newTheme);
    localStorage.setItem("theme", newTheme);
    const root = window.document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(newTheme);
  };

  return { theme, setTheme: setThemeAndStore };
}


function AppLayout({ children }: { children: React.ReactNode }) {
  const { logout, isAuthenticated } = useAuth();
  const { t, language, setLanguage, dir } = useLanguage();
  const { theme, setTheme } = useCustomTheme();
  const [location, setLocation] = useLocation();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Initialize theme class on mount
  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(theme);
  }, [theme]);

  // Use API but handle lack of auth gracefully
  const { data: user } = useGetMe({ 
    query: { 
      enabled: isAuthenticated,
      queryKey: getGetMeQueryKey()
    } 
  });

  if (!isAuthenticated && location !== "/login" && location !== "/register") {
    setLocation("/login");
    return null;
  }

  const toggleLanguage = () => {
    setLanguage(language === "en" ? "ar" : "en");
  };

  const toggleTheme = () => {
    setTheme(theme === "dark" ? "light" : "dark");
  };

  const navItems = [
    { href: "/", label: t("dashboard"), icon: LayoutDashboard },
    { href: "/chat", label: t("chat"), icon: MessageSquare },
    { href: "/assets", label: t("assetsList"), icon: Library },
  ];

  const NavLinks = () => (
    <>
      {navItems.map((item) => {
        const isActive = location === item.href || (item.href !== "/" && location.startsWith(item.href));
        return (
          <Button
            key={item.href}
            variant={isActive ? "secondary" : "ghost"}
            className={cn(
              "justify-start gap-3 w-full",
              isActive ? "bg-secondary text-secondary-foreground font-medium" : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => {
              setLocation(item.href);
              setIsMobileMenuOpen(false);
            }}
            data-testid={`nav-${item.href.replace("/", "") || "home"}`}
          >
            <item.icon className="h-4 w-4" />
            {item.label}
          </Button>
        );
      })}
    </>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-background text-foreground selection:bg-primary/20">
      {/* Sidebar for Desktop */}
      {isAuthenticated && (
        <aside className="hidden md:flex w-64 flex-col border-e bg-card/50 backdrop-blur-xl transition-all duration-300">
          <div className="p-6 flex items-center gap-3 border-b">
            <div className="w-8 h-8 rounded-md bg-primary flex items-center justify-center text-primary-foreground font-bold shadow-md shadow-primary/20">
              BA
            </div>
            <h1 className="font-semibold text-lg tracking-tight truncate">Bilingual Assets</h1>
          </div>
          
          <nav className="flex-1 overflow-y-auto py-6 px-4 space-y-1">
            <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-4 px-2">
              Menu
            </div>
            <NavLinks />
          </nav>
          
          <div className="p-4 border-t space-y-4">
            <div className="flex items-center justify-between px-2">
              <Button variant="ghost" size="icon" onClick={toggleTheme} className="text-muted-foreground" data-testid="btn-toggle-theme">
                {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>
              <Button variant="ghost" size="icon" onClick={toggleLanguage} className="text-muted-foreground font-semibold" data-testid="btn-toggle-language">
                {language === "en" ? "ع" : "EN"}
              </Button>
            </div>
            
            <div className="flex items-center gap-3 px-2 py-2">
              <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center text-xs font-medium">
                {user?.organizationName?.substring(0, 2).toUpperCase() || "OR"}
              </div>
              <div className="flex-1 truncate">
                <p className="text-sm font-medium truncate">{user?.organizationName || "Loading..."}</p>
                <p className="text-xs text-muted-foreground truncate">{user?.email || "..."}</p>
              </div>
              <Button variant="ghost" size="icon" onClick={logout} className="text-muted-foreground hover:text-destructive" data-testid="btn-logout">
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </aside>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Mobile Header */}
        {isAuthenticated && (
          <header className="md:hidden flex items-center justify-between p-4 border-b bg-background/80 backdrop-blur-sm z-10">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-md bg-primary flex items-center justify-center text-primary-foreground font-bold">
                BA
              </div>
              <h1 className="font-semibold tracking-tight truncate">Bilingual Assets</h1>
            </div>
            
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="icon" onClick={toggleLanguage} className="text-muted-foreground font-semibold">
                {language === "en" ? "ع" : "EN"}
              </Button>
              <Sheet open={isMobileMenuOpen} onOpenChange={setIsMobileMenuOpen}>
                <SheetTrigger asChild>
                  <Button variant="ghost" size="icon">
                    <Menu className="h-5 w-5" />
                  </Button>
                </SheetTrigger>
                <SheetContent side={dir === "rtl" ? "right" : "left"} className="w-72 flex flex-col">
                  <div className="flex-1 py-6 space-y-1">
                    <NavLinks />
                  </div>
                  <div className="pt-6 border-t flex items-center justify-between">
                    <div className="flex items-center gap-3">
                       <div className="w-8 h-8 rounded-full bg-secondary flex items-center justify-center text-xs font-medium">
                        {user?.organizationName?.substring(0, 2).toUpperCase() || "OR"}
                      </div>
                      <div className="truncate">
                        <p className="text-sm font-medium truncate">{user?.organizationName || "Loading..."}</p>
                      </div>
                    </div>
                    <Button variant="ghost" size="icon" onClick={toggleTheme}>
                      {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                    </Button>
                  </div>
                  <Button variant="destructive" className="w-full mt-4 gap-2" onClick={logout}>
                    <LogOut className="h-4 w-4" />
                    {t("logout")}
                  </Button>
                </SheetContent>
              </Sheet>
            </div>
          </header>
        )}

        {/* Page Content */}
        <main className={cn(
          "flex-1 overflow-auto bg-muted/20 relative",
          !isAuthenticated && "bg-background"
        )}>
          {children}
        </main>
      </div>
    </div>
  );
}

// Rest of App.tsx implementation...

export default function App() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        refetchOnWindowFocus: false,
        retry: 1,
      },
    },
  });

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <LanguageProvider>
          <TooltipProvider>
            <WouterRouter base={import.meta.env.BASE_URL?.replace(/\/$/, "")}>
              <AppLayout>
                <Switch>
                  <Route path="/login" component={Login} />
                  <Route path="/register" component={Register} />
                  <Route path="/" component={Dashboard} />
                  <Route path="/chat" component={Chat} />
                  <Route path="/chat/:sessionId" component={Chat} />
                  <Route path="/assets" component={Assets} />
                  <Route path="/assets/new" component={AssetForm} />
                  <Route path="/assets/:id" component={AssetForm} />
                  <Route component={NotFound} />
                </Switch>
              </AppLayout>
            </WouterRouter>
            <Toaster />
          </TooltipProvider>
        </LanguageProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
