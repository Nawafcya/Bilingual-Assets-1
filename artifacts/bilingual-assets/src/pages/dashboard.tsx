import { useLanguage } from "@/hooks/use-language";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useGetUsageSummary, useGetUsageStats, useListChatSessions, getGetUsageSummaryQueryKey, getGetUsageStatsQueryKey, getListChatSessionsQueryKey } from "@workspace/api-client-react";
import { format } from "date-fns";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, BarChart, Bar } from "recharts";
import { Loader2, Activity, Database, MessageSquare, Zap, ArrowRight, ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocation } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";

export default function Dashboard() {
  const { t, dir } = useLanguage();
  const [, setLocation] = useLocation();

  const { data: summary, isLoading: isSummaryLoading } = useGetUsageSummary({
    query: { queryKey: getGetUsageSummaryQueryKey() }
  });

  const { data: stats, isLoading: isStatsLoading } = useGetUsageStats(
    { period: "month" },
    { query: { queryKey: getGetUsageStatsQueryKey({ period: "month" }) } }
  );

  const { data: sessions, isLoading: isSessionsLoading } = useListChatSessions({
    query: { queryKey: getListChatSessionsQueryKey() }
  });

  const isRtl = dir === "rtl";

  return (
    <div className="p-6 md:p-8 space-y-8 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("dashboard")}</h1>
          <p className="text-muted-foreground">{t("usageSummary")}</p>
        </div>
        <Button onClick={() => setLocation("/chat")} data-testid="btn-new-chat">
          <MessageSquare className="mr-2 h-4 w-4" />
          {t("newChat")}
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="bg-card/50 backdrop-blur-sm border-primary/10">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("totalRequests")}</CardTitle>
            <Activity className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {isSummaryLoading ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <>
                <div className="text-2xl font-bold">{summary?.totalRequests.toLocaleString() || 0}</div>
                <p className="text-xs text-muted-foreground mt-1">Total API calls</p>
              </>
            )}
          </CardContent>
        </Card>
        
        <Card className="bg-card/50 backdrop-blur-sm border-primary/10">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("tokensSaved")}</CardTitle>
            <Zap className="h-4 w-4 text-chart-2" />
          </CardHeader>
          <CardContent>
            {isSummaryLoading ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <>
                <div className="text-2xl font-bold text-chart-2">{(summary?.totalTokensSaved || 0).toLocaleString()}</div>
                <p className="text-xs text-muted-foreground mt-1">Via RLM compression</p>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card/50 backdrop-blur-sm border-primary/10">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("compressionRatio")}</CardTitle>
            <Database className="h-4 w-4 text-chart-3" />
          </CardHeader>
          <CardContent>
            {isSummaryLoading ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <>
                <div className="text-2xl font-bold text-chart-3">{((summary?.averageCompressionRatio || 0) * 100).toFixed(1)}%</div>
                <p className="text-xs text-muted-foreground mt-1">Average reduction</p>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card/50 backdrop-blur-sm border-primary/10">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("costSaved")}</CardTitle>
            <div className="text-sm font-medium text-chart-4">$</div>
          </CardHeader>
          <CardContent>
            {isSummaryLoading ? (
              <Skeleton className="h-8 w-24" />
            ) : (
              <>
                <div className="text-2xl font-bold text-chart-4">${(summary?.totalCostSaved || 0).toFixed(2)}</div>
                <p className="text-xs text-muted-foreground mt-1">Estimated savings</p>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-7">
        {/* Chart */}
        <Card className="md:col-span-4 lg:col-span-5 bg-card/50 backdrop-blur-sm border-primary/10">
          <CardHeader>
            <CardTitle>{t("usageOverTime")}</CardTitle>
            <CardDescription>Token consumption and savings over the last 30 days</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px]">
            {isStatsLoading ? (
              <div className="h-full w-full flex items-center justify-center">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : stats?.data?.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={stats.data} margin={{ top: 10, right: 30, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorOriginal" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="hsl(var(--muted-foreground))" stopOpacity={0.3}/>
                      <stop offset="95%" stopColor="hsl(var(--muted-foreground))" stopOpacity={0}/>
                    </linearGradient>
                    <linearGradient id="colorCompressed" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.8}/>
                      <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" tickFormatter={(val) => format(new Date(val), "MMM dd")} stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="hsl(var(--muted-foreground))" fontSize={12} tickLine={false} axisLine={false} tickFormatter={(val) => `${val / 1000}k`} />
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                  <Tooltip 
                    contentStyle={{ backgroundColor: "hsl(var(--card))", borderColor: "hsl(var(--border))", borderRadius: "8px", color: "hsl(var(--foreground))" }}
                    itemStyle={{ color: "hsl(var(--foreground))" }}
                    labelFormatter={(val) => format(new Date(val), "MMM dd, yyyy")}
                  />
                  <Area type="monotone" dataKey="originalTokens" name="Original Tokens" stroke="hsl(var(--muted-foreground))" fillOpacity={1} fill="url(#colorOriginal)" />
                  <Area type="monotone" dataKey="compressedTokens" name="Compressed Tokens" stroke="hsl(var(--primary))" fillOpacity={1} fill="url(#colorCompressed)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full w-full flex items-center justify-center text-muted-foreground">
                No usage data available
              </div>
            )}
          </CardContent>
        </Card>

        {/* Recent Sessions */}
        <Card className="md:col-span-3 lg:col-span-2 bg-card/50 backdrop-blur-sm border-primary/10 flex flex-col">
          <CardHeader>
            <CardTitle>{t("recentSessions")}</CardTitle>
            <CardDescription>Your latest AI conversations</CardDescription>
          </CardHeader>
          <CardContent className="flex-1 overflow-auto">
            {isSessionsLoading ? (
              <div className="space-y-4">
                {[1, 2, 3, 4].map(i => (
                  <div key={i} className="flex items-center gap-4">
                    <Skeleton className="h-10 w-10 rounded-full" />
                    <div className="space-y-2 flex-1">
                      <Skeleton className="h-4 w-full" />
                      <Skeleton className="h-3 w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : sessions?.length ? (
              <div className="space-y-4">
                {sessions.slice(0, 5).map(session => (
                  <div 
                    key={session.id} 
                    className="flex items-center justify-between p-3 rounded-lg border bg-background/50 hover:bg-accent/50 cursor-pointer transition-colors group"
                    onClick={() => setLocation(`/chat/${session.id}`)}
                    data-testid={`session-item-${session.id}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{session.title}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[10px] bg-secondary text-secondary-foreground px-1.5 py-0.5 rounded font-mono">
                          {session.model}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          {session.messageCount} msgs
                        </span>
                      </div>
                    </div>
                    {isRtl ? (
                      <ArrowLeft className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-transform group-hover:-translate-x-1" />
                    ) : (
                      <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-transform group-hover:translate-x-1" />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center space-y-3">
                <MessageSquare className="h-8 w-8 text-muted-foreground/50" />
                <p className="text-sm text-muted-foreground">No recent sessions found.</p>
                <Button variant="outline" size="sm" onClick={() => setLocation("/chat")}>
                  Start a chat
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
