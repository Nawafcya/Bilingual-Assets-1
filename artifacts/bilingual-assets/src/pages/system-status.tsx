import { useEffect, useState } from "react";
import { useLanguage } from "@/hooks/use-language";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Lock, Database, Zap, DollarSign, Activity, Loader2, ShieldCheck, ShieldAlert, ShieldQuestion } from "lucide-react";
import { getEncryptionSnapshot, type EncryptionSnapshot } from "@/lib/encryption";

const REFRESH_MS = 3000;
const API_BASE = `${import.meta.env.BASE_URL ?? "/"}api`.replace(/\/+/g, "/");

function authHeaders(): HeadersInit {
  const token = typeof window !== "undefined" ? localStorage.getItem("ba_token") : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers: authHeaders() });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

interface CacheStats {
  enabled: boolean;
  vectorEnabled: boolean;
  size: number;
  max: number;
  exactHits: number;
  vectorHits: number;
  misses: number;
  sets: number;
  evictions: number;
  hitRate: number;
  similarityThreshold: number;
  embedDim: number;
}

interface BreakerInfo {
  providerId: string;
  state: "closed" | "open" | "half_open";
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
  totalShortCircuits: number;
  openedAt: number | null;
  lastFailureMessage: string | null;
  cooldownMsRemaining: number;
}

interface BreakersResponse {
  failureThreshold: number;
  cooldownMs: number;
  failoverEnabled: boolean;
  providers: BreakerInfo[];
}

interface SessionBudgetResponse {
  enabled: boolean;
  thresholds: { warn: number; downgrade: number; hardDowngrade: number; ceiling: number };
  ttlMs: number;
  userId: string;
  budgetUsd: number;
  spentUsd: number;
  utilizationPct: number;
  startedAt: number;
  lastActivityAt: number;
  requestCount: number;
}

function usePoll<T>(fn: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await fn();
        if (alive) { setData(r); setError(null); }
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "fetch failed");
      }
    };
    tick();
    const id = setInterval(tick, REFRESH_MS);
    return () => { alive = false; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error };
}

function StatPill({ label, value, tone = "default" }: { label: string; value: string | number; tone?: "default" | "good" | "warn" | "bad" }) {
  const colors: Record<string, string> = {
    default: "bg-muted text-foreground",
    good: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    warn: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
    bad: "bg-red-500/10 text-red-600 dark:text-red-400",
  };
  return (
    <div className={`rounded-md px-3 py-2 ${colors[tone]}`}>
      <div className="text-[10px] uppercase tracking-wider opacity-70">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function BreakerStatePill({ state }: { state: BreakerInfo["state"] }) {
  if (state === "closed") return <Badge className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30 gap-1"><ShieldCheck className="h-3 w-3" />closed</Badge>;
  if (state === "open") return <Badge className="bg-red-500/15 text-red-700 dark:text-red-400 border-red-500/30 gap-1"><ShieldAlert className="h-3 w-3" />open</Badge>;
  return <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30 gap-1"><ShieldQuestion className="h-3 w-3" />half-open</Badge>;
}

export default function SystemStatus() {
  const { t } = useLanguage();
  const { data: cache } = usePoll<CacheStats>(() => getJson<CacheStats>("/admin/cache-stats"));
  const { data: breakers } = usePoll<BreakersResponse>(() => getJson<BreakersResponse>("/admin/breakers"));
  const { data: budget } = usePoll<SessionBudgetResponse>(() => getJson<SessionBudgetResponse>("/admin/session-budget"));

  // Encryption is purely client-side, so we read its in-memory snapshot directly.
  const [enc, setEnc] = useState<EncryptionSnapshot | null>(null);
  useEffect(() => {
    const tick = () => setEnc(getEncryptionSnapshot());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const budgetTone =
    !budget ? "default"
      : budget.utilizationPct >= 100 ? "bad"
      : budget.utilizationPct >= budget.thresholds.hardDowngrade * 100 ? "bad"
      : budget.utilizationPct >= budget.thresholds.downgrade * 100 ? "warn"
      : budget.utilizationPct >= budget.thresholds.warn * 100 ? "warn"
      : "good";

  return (
    <div className="p-6 md:p-8 space-y-6 max-w-7xl mx-auto">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">{t("systemStatus")}</h1>
          <p className="text-muted-foreground">{t("systemStatusDesc")}</p>
        </div>
        <div className="text-xs text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-3 w-3 animate-spin" />{t("refreshing")}
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        {/* ─── Encryption ─────────────────────────────────────── */}
        <Card data-testid="card-encryption">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Lock className="h-5 w-5 text-primary" />{t("encryption")}</CardTitle>
            <CardDescription>{t("encryptionDesc")}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-2">
            <StatPill label="Algorithm" value={enc?.algorithm ?? "AES-256-GCM"} />
            <StatPill label="Key Bits" value={enc?.keyBits ?? 256} />
            <StatPill label="Active Key" value={enc?.activeKeyId?.slice(0, 8) ?? "—"} />
            <StatPill label="Encrypts" value={enc?.totalEncryptions ?? 0} tone="good" />
            <StatPill label="Decrypts" value={enc?.totalDecryptions ?? 0} tone="good" />
            <StatPill label="Placeholders" value={enc?.totalPlaceholders ?? 0} />
          </CardContent>
        </Card>

        {/* ─── Vector Cache ───────────────────────────────────── */}
        <Card data-testid="card-cache">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Database className="h-5 w-5 text-primary" />{t("vectorCache")}</CardTitle>
            <CardDescription>{t("vectorCacheDesc")} · cosine ≥ {cache?.similarityThreshold ?? "—"}</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-3 gap-2">
            <StatPill label={t("hitRate")} value={`${cache?.hitRate ?? 0}%`} tone={cache && cache.hitRate > 30 ? "good" : "default"} />
            <StatPill label={t("cacheSize")} value={cache ? `${cache.size}/${cache.max}` : "—"} />
            <StatPill label={t("threshold")} value={cache?.similarityThreshold ?? "—"} />
            <StatPill label={t("exactHits")} value={cache?.exactHits ?? 0} tone="good" />
            <StatPill label={t("vectorHits")} value={cache?.vectorHits ?? 0} tone="good" />
            <StatPill label={t("misses")} value={cache?.misses ?? 0} />
          </CardContent>
        </Card>

        {/* ─── Circuit Breakers ───────────────────────────────── */}
        <Card data-testid="card-breakers" className="md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Zap className="h-5 w-5 text-primary" />{t("circuitBreakers")}</CardTitle>
            <CardDescription>
              {t("circuitBreakersDesc")} · trip after {breakers?.failureThreshold ?? "—"} failures · {(breakers?.cooldownMs ?? 0) / 1000}s cooldown
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!breakers || breakers.providers.length === 0 ? (
              <div className="text-sm text-muted-foreground py-4 text-center">No provider activity yet — send a chat to populate.</div>
            ) : (
              <div className="space-y-2">
                {breakers.providers.map((p) => (
                  <div key={p.providerId} className="flex items-center justify-between border rounded-md p-3 gap-3 flex-wrap" data-testid={`breaker-${p.providerId}`}>
                    <div className="flex items-center gap-3 min-w-0">
                      <BreakerStatePill state={p.state} />
                      <div className="font-mono text-sm truncate">{p.providerId}</div>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-muted-foreground tabular-nums">
                      <span>✓ {p.totalSuccesses}</span>
                      <span>✗ {p.totalFailures} ({p.consecutiveFailures} in a row)</span>
                      <span>⊘ {p.totalShortCircuits}</span>
                      {p.state === "open" && p.cooldownMsRemaining > 0 && (
                        <span className="text-amber-600 dark:text-amber-400">{t("cooldown")}: {Math.ceil(p.cooldownMsRemaining / 1000)}s</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ─── Session Budget ─────────────────────────────────── */}
        <Card data-testid="card-budget" className="md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><DollarSign className="h-5 w-5 text-primary" />{t("sessionBudget")}</CardTitle>
            <CardDescription>
              {t("sessionBudgetDesc")} · warn {(budget?.thresholds.warn ?? 0) * 100}% · downgrade {(budget?.thresholds.downgrade ?? 0) * 100}% · hard {(budget?.thresholds.hardDowngrade ?? 0) * 100}%
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <StatPill label={t("spent")} value={`$${budget?.spentUsd.toFixed(4) ?? "0.0000"}`} tone={budgetTone as "default" | "good" | "warn" | "bad"} />
              <StatPill label={t("budget")} value={`$${budget?.budgetUsd.toFixed(2) ?? "—"}`} />
              <StatPill label={t("utilization")} value={`${budget?.utilizationPct ?? 0}%`} tone={budgetTone as "default" | "good" | "warn" | "bad"} />
              <StatPill label={t("requests")} value={budget?.requestCount ?? 0} />
            </div>
            <div className="space-y-1">
              <Progress value={Math.min(100, budget?.utilizationPct ?? 0)} className="h-2" />
              <div className="relative h-3 text-[10px] text-muted-foreground">
                {budget && (
                  <>
                    <span style={{ position: "absolute", left: `${budget.thresholds.warn * 100}%`, transform: "translateX(-50%)" }}>warn</span>
                    <span style={{ position: "absolute", left: `${budget.thresholds.downgrade * 100}%`, transform: "translateX(-50%)" }}>downgrade</span>
                    <span style={{ position: "absolute", left: `${budget.thresholds.hardDowngrade * 100}%`, transform: "translateX(-50%)" }}>hard</span>
                  </>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground text-center pt-4 flex items-center justify-center gap-2">
        <Activity className="h-3 w-3" /> All four optimization layers running in real time.
      </p>
    </div>
  );
}
