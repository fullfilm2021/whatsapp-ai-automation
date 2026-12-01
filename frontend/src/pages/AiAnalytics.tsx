import { useState, useEffect } from "react"
import {
  LineChart,
  Bot,
  Zap,
  Activity,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Trash2,
  Clock,
  Sparkles,
  Key,
  Layers,
  Volume2,
  Eye,
  X,
  ChevronRight,
  TrendingUp
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { modalConfirm, modalAlert } from "@/components/ui/modal-alert"

interface OverviewStats {
  totalCalls: number
  totalTokens: number
  promptTokens: number
  candidateTokens: number
  avgLatencyMs: number
  successRate: number
  activeKeys: number
}

interface ModelStatItem {
  model: string
  calls: number
  totalTokens: number
  sharePct?: number
}

interface KeyStatItem {
  maskedKey: string
  keyIndex?: number
  calls: number
  errors: number
  successRate: number
  avgLatencyMs: number
  status: string
}

interface TelemetryLogItem {
  id: string | number
  task_type: string
  model_name: string
  prompt_tokens: number
  candidate_tokens: number
  total_tokens: number
  latency_ms: number
  status: string
  error_message?: string
  caller_number?: string
  session_id?: string
  created_at: string
}

export function AiAnalytics() {
  const [overview, setOverview] = useState<OverviewStats>({
    totalCalls: 0,
    totalTokens: 0,
    promptTokens: 0,
    candidateTokens: 0,
    avgLatencyMs: 0,
    successRate: 100,
    activeKeys: 0,
  })
  const [models, setModels] = useState<ModelStatItem[]>([])
  const [keys, setKeys] = useState<KeyStatItem[]>([])
  const [logs, setLogs] = useState<TelemetryLogItem[]>([])
  const [loading, setLoading] = useState(true)

  // Log Detail Modal
  const [detailModalLog, setDetailModalLog] = useState<TelemetryLogItem | null>(null)

  // Fetch all analytics endpoints
  const fetchAllAnalytics = async () => {
    setLoading(true)
    try {
      const [overRes, modRes, keyRes, logRes] = await Promise.all([
        api.get("/ai-analytics/overview").catch(() => ({ data: {} })),
        api.get("/ai-analytics/models").catch(() => ({ data: [] })),
        api.get("/ai-analytics/keys").catch(() => ({ data: [] })),
        api.get("/ai-analytics/logs?limit=50").catch(() => ({ data: [] })),
      ])

      const o = overRes.data || {}
      setOverview({
        totalCalls: o.totalCalls || o.total_calls || 0,
        totalTokens: o.totalTokens || o.total_tokens || 0,
        promptTokens: o.promptTokens || o.prompt_tokens || 0,
        candidateTokens: o.candidateTokens || o.candidate_tokens || 0,
        avgLatencyMs: Math.round(o.avgLatencyMs || o.avg_latency || 0),
        successRate: o.successRate !== undefined ? Math.round(o.successRate) : 100,
        activeKeys: o.activeKeys || o.active_keys || 0,
      })

      setModels(modRes.data || [])
      setKeys(keyRes.data || [])
      setLogs(logRes.data?.logs || logRes.data || [])
    } catch (e) {
      console.warn("Failed to fetch analytics", e)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAllAnalytics()
  }, [])

  // Clear Logs
  const handleClearLogs = async () => {
    const confirmed = await modalConfirm({
      title: "Purge AI Telemetry Logs",
      message: "Are you sure you want to purge all AI telemetry execution logs? This cannot be undone.",
      type: "danger",
      confirmText: "Purge Logs",
    })
    if (!confirmed) return
    try {
      await api.delete("/ai-analytics/logs")
      setLogs([])
      fetchAllAnalytics()
    } catch (err: any) {
      modalAlert({
        title: "Purge Failed",
        message: err.message || "Failed to purge logs",
        type: "danger",
      })
    }
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Banner Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 shadow-sm">
            <LineChart className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
              AI Telemetry & Usage Analytics
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Live Google Gemini token consumption, latency benchmarks, multi-key rotation health & execution logs.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchAllAnalytics}
            disabled={loading}
            className="gap-1.5 text-xs h-9 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh Telemetry</span>
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleClearLogs}
            className="gap-1.5 text-xs h-9 border-destructive/30 text-destructive hover:bg-destructive/10 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Purge Logs</span>
          </Button>
        </div>
      </div>

      {/* Metric Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Total AI Calls
            </span>
            <span className="text-2xl font-black text-foreground font-heading mt-1 block">
              {overview.totalCalls.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground">{overview.successRate}% Success Rate</span>
          </div>
          <div className="p-3 rounded-xl bg-indigo-500/10 text-indigo-400">
            <Bot className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Token Consumption
            </span>
            <span className="text-2xl font-black text-emerald-500 font-heading mt-1 block">
              {(overview.totalTokens / 1000).toFixed(1)}k
            </span>
            <span className="text-[10px] text-muted-foreground font-mono">
              In: {(overview.promptTokens / 1000).toFixed(1)}k • Out: {(overview.candidateTokens / 1000).toFixed(1)}k
            </span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-500">
            <Zap className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Average Latency
            </span>
            <span className="text-2xl font-black text-sky-400 font-heading mt-1 block font-mono">
              {overview.avgLatencyMs}ms
            </span>
            <span className="text-[10px] text-muted-foreground">Gemini roundtrip speed</span>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/10 text-sky-400">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Rotated API Keys
            </span>
            <span className="text-2xl font-black text-amber-400 font-heading mt-1 block">
              {overview.activeKeys || keys.length}
            </span>
            <span className="text-[10px] text-muted-foreground">Round-robin pool active</span>
          </div>
          <div className="p-3 rounded-xl bg-amber-500/10 text-amber-400">
            <Key className="w-5 h-5" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Model Usage & Key Health (5 cols) */}
        <div className="xl:col-span-5 space-y-6">
          {/* Models Breakdown */}
          <Card className="border-border/60 shadow-md">
            <CardHeader className="p-4 border-b border-border/40 pb-3">
              <CardTitle className="text-xs font-bold flex items-center gap-2">
                <Layers className="w-3.5 h-3.5 text-indigo-400" />
                Model Distribution & Volume
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              {models.length === 0 ? (
                <div className="text-center py-6 text-xs text-muted-foreground">
                  <span>No model usage recorded yet.</span>
                </div>
              ) : (
                models.map((m, idx) => {
                  const share = overview.totalCalls > 0 ? Math.round((m.calls / overview.totalCalls) * 100) : 0
                  return (
                    <div key={idx} className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-foreground">{m.model}</span>
                        <span className="text-[11px] text-muted-foreground font-mono">
                          {m.calls} calls ({share}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-muted rounded-full overflow-hidden">
                        <div
                          className="h-full bg-indigo-500 rounded-full"
                          style={{ width: `${share}%` }}
                        />
                      </div>
                    </div>
                  )
                })
              )}
            </CardContent>
          </Card>

          {/* API Key Health Matrix */}
          <Card className="border-border/60 shadow-md">
            <CardHeader className="p-4 border-b border-border/40 pb-3">
              <CardTitle className="text-xs font-bold flex items-center gap-2">
                <Key className="w-3.5 h-3.5 text-amber-400" />
                Gemini API Key Rotation Health
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              {keys.length === 0 ? (
                <div className="text-center py-6 text-xs text-muted-foreground">
                  <span>No API keys registered in rotation pool.</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {keys.map((k, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-card border border-border/50 flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="font-mono font-bold text-foreground block">
                          {k.maskedKey || `Key #${idx + 1}`}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-mono">
                          {k.calls || 0} calls • {k.avgLatencyMs || 0}ms avg
                        </span>
                      </div>

                      <Badge
                        variant="outline"
                        className={`text-[10px] font-bold ${
                          (k.errors || 0) === 0
                            ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                            : "text-rose-400 border-rose-500/30 bg-rose-500/10"
                        }`}
                      >
                        {(k.errors || 0) === 0 ? "Healthy" : `${k.errors} errors`}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Telemetry Execution Logs Stream (7 cols) */}
        <div className="xl:col-span-7 space-y-6">
          <Card className="border-border/60 shadow-md">
            <CardHeader className="p-4 border-b border-border/40 pb-3 flex flex-row items-center justify-between">
              <CardTitle className="text-xs font-bold flex items-center gap-2">
                <Activity className="w-3.5 h-3.5 text-emerald-400" />
                Live Telemetry Execution Stream ({logs.length})
              </CardTitle>
              <Badge variant="outline" className="text-[10px] font-mono">
                Real-Time
              </Badge>
            </CardHeader>

            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border/50 text-[10px] font-mono text-muted-foreground uppercase">
                      <th className="py-2.5 px-3">Task</th>
                      <th className="py-2.5 px-3">Model</th>
                      <th className="py-2.5 px-3 text-right">Tokens</th>
                      <th className="py-2.5 px-3 text-right">Latency</th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                      <th className="py-2.5 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/20 font-mono">
                    {loading ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-muted-foreground">
                          <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-indigo-400" />
                          <span>Loading telemetry logs...</span>
                        </td>
                      </tr>
                    ) : logs.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-12 text-center text-muted-foreground">
                          <span>No telemetry records captured yet. Send a message to generate logs!</span>
                        </td>
                      </tr>
                    ) : (
                      logs.map((log) => {
                        const isOk = log.status === "SUCCESS" || log.status === "200" || !log.error_message
                        return (
                          <tr key={log.id} className="hover:bg-muted/30 transition-colors">
                            <td className="py-2.5 px-3 font-semibold text-foreground">
                              {log.task_type || "CHAT"}
                            </td>
                            <td className="py-2.5 px-3 text-muted-foreground text-[11px] truncate max-w-[120px]">
                              {log.model_name || "gemini-3.5-flash-lite"}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-foreground">
                              {log.total_tokens || 0}
                            </td>
                            <td className="py-2.5 px-3 text-right text-muted-foreground">
                              {log.latency_ms || 0}ms
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <Badge
                                variant="outline"
                                className={`text-[9px] py-0 px-1 font-bold ${
                                  isOk
                                    ? "text-emerald-400 border-emerald-500/30"
                                    : "text-rose-400 border-rose-500/30"
                                }`}
                              >
                                {isOk ? "OK" : "ERR"}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                onClick={() => setDetailModalLog(log)}
                                className="p-1 rounded text-muted-foreground hover:text-indigo-400 hover:bg-muted"
                                title="Inspect Log Details"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* LOG DETAIL INSPECTOR MODAL */}
      {detailModalLog && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Activity className="w-4 h-4 text-indigo-400" />
                <span>AI Execution Log #{detailModalLog.id}</span>
              </div>
              <button onClick={() => setDetailModalLog(null)} className="text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Task Type</span>
                  <span className="font-bold text-foreground mt-0.5 block">{detailModalLog.task_type}</span>
                </div>

                <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Model</span>
                  <span className="font-mono text-foreground mt-0.5 block">{detailModalLog.model_name}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Prompt Tokens</span>
                  <span className="font-mono font-bold text-foreground">{detailModalLog.prompt_tokens || 0}</span>
                </div>

                <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Candidate Tokens</span>
                  <span className="font-mono font-bold text-foreground">{detailModalLog.candidate_tokens || 0}</span>
                </div>

                <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Latency</span>
                  <span className="font-mono font-bold text-sky-400">{detailModalLog.latency_ms || 0}ms</span>
                </div>
              </div>

              {detailModalLog.error_message && (
                <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive space-y-1">
                  <span className="font-bold block">Error Exception:</span>
                  <p className="font-mono text-[11px] leading-relaxed">{detailModalLog.error_message}</p>
                </div>
              )}

              <div className="p-3 rounded-xl bg-muted/40 border border-border/40 font-mono text-[11px] text-muted-foreground">
                Logged At: {new Date(detailModalLog.created_at).toLocaleString()}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
