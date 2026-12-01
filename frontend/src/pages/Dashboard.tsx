import { useState, useEffect, useRef } from "react"
import { useNavigate } from "react-router-dom"
import {
  Crown,
  Smartphone,
  Server,
  HardDrive,
  Cpu,
  Activity,
  Clock,
  RefreshCw,
  Plus,
  ArrowUpRight,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Trash2,
  Send,
  Phone,
  ShieldCheck,
  Zap,
  Bot,
  MessageSquare,
  Copy,
  Check,
  Filter,
  ExternalLink,
  Sparkles,
  Inbox,
  RotateCw,
  Ban,
  CalendarDays,
  Hourglass,
  SlidersHorizontal,
  ArrowDown,
  ArrowUp,
  X,
  Power
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { wsService } from "@/lib/websocket"
import { modalConfirm } from "@/components/ui/modal-alert"
import { toast } from "sonner"

interface QueueJob {
  id: string | number
  session_id: string
  job_type: string
  payload: any
  priority?: number
  scheduled_at?: string
  created_at?: string
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED"
  error_message?: string
}

export function Dashboard() {
  const navigate = useNavigate()
  const [loading, setLoading] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Top Metrics
  const [stats, setStats] = useState({
    totalSessions: 0,
    activeSessions: 0,
    totalMessages: 0,
    pendingQueueJobs: 0,
  })

  // Subscription Plan
  const [subscription, setSubscription] = useState<any>(null)

  // System Resources
  const [system, setSystem] = useState<any>(null)

  // 7-Day Usage Analytics
  const [usageData, setUsageData] = useState<{
    daily: Array<{ date: string; label: string; sent: number; received: number; aiReplies: number }>
    broadcast: { totalCampaigns: number; totalRecipients: number; totalSent: number; totalFailed: number; deliveryRate: number }
  } | null>(null)

  // Sessions List
  const [sessions, setSessions] = useState<any[]>([])
  const [hideOnboarding, setHideOnboarding] = useState<boolean>(() => {
    try {
      return localStorage.getItem("wa_hide_onboarding") === "1"
    } catch {
      return false
    }
  })

  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showQueueModal, setShowQueueModal] = useState(false)
  const [showUpgradeModal, setShowUpgradeModal] = useState(false)

  // Create Session Form
  const [newSessName, setNewSessName] = useState("")
  const [newSessWebhook, setNewSessWebhook] = useState("")
  const [creatingSession, setCreatingSession] = useState(false)

  // Queue Jobs State
  const [queueJobs, setQueueJobs] = useState<QueueJob[]>([])
  const [queueFilter, setQueueFilter] = useState<"PENDING" | "PROCESSING" | "FAILED" | "COMPLETED" | "ALL">("PENDING")
  const [loadingQueue, setLoadingQueue] = useState(false)
  const [rebooting, setRebooting] = useState(false)

  // User details
  const currentUser = (() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "null")
    } catch {
      return null
    }
  })()
  const isAdmin = currentUser?.role === "admin"

  // Fetch Dashboard Stats & System Resources
  const loadStats = async (isManual = false) => {
    if (isManual) setLoading(true)
    try {
      const res = await api.get("/dashboard/stats")
      const data = res.data?.data || res.data || {}

      if (data) {
        setStats({
          totalSessions: data.totalSessions || 0,
          activeSessions: data.activeSessions || 0,
          totalMessages: data.totalMessages || 0,
          pendingQueueJobs: data.pendingQueueJobs || 0,
        })

        if (data.subscription) {
          setSubscription(data.subscription)
        }

        if (data.system) {
          setSystem(data.system)
        }
      }

      // Also load sessions & 7-day usage analytics
      loadSessions()
      api.get("/dashboard/usage").then((uRes) => {
        const uData = uRes.data?.data || uRes.data
        if (uData && Array.isArray(uData.daily)) setUsageData(uData)
      }).catch(() => {})
      if (isManual) toast.success("Dashboard metrics refreshed!")
    } catch (err: any) {
      console.warn("Failed to load dashboard stats:", err)
    } finally {
      if (isManual) setLoading(false)
    }
  }

  // Fetch WhatsApp Sessions
  const loadSessions = async () => {
    try {
      const res = await api.get("/sessions")
      const list = res.data?.data || res.data?.sessions || res.data || []
      setSessions(Array.isArray(list) ? list : [])
    } catch (e) {}
  }

  // Fetch Queue Jobs
  const loadQueueJobs = async () => {
    setLoadingQueue(true)
    try {
      const res = await api.get(`/dashboard/queue-jobs?status=${queueFilter}&limit=100`)
      const list = res.data?.data || res.data || []
      setQueueJobs(Array.isArray(list) ? list : [])
    } catch (err: any) {
      toast.error("Failed to load queue jobs")
    } finally {
      setLoadingQueue(false)
    }
  }

  // Delete Single Queue Job
  const handleDeleteJob = async (id: string | number) => {
    const confirmed = await modalConfirm({
      title: "Cancel Queue Job",
      message: `Are you sure you want to cancel and remove queue job #${id}?`,
      type: "warning",
      confirmText: "Cancel Job",
    })
    if (!confirmed) return
    try {
      await api.delete(`/dashboard/queue-jobs/${id}`)
      toast.success(`Queue job #${id} removed`)
      loadQueueJobs()
      loadStats()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete job")
    }
  }

  // Clear Completed Queue Jobs
  const handleClearCompleted = async () => {
    const confirmed = await modalConfirm({
      title: "Clear Completed Queue Jobs",
      message: "Are you sure you want to clear all completed queue jobs from history?",
      type: "info",
      confirmText: "Clear Completed",
    })
    if (!confirmed) return
    try {
      await api.post("/dashboard/queue-jobs/clear", { status: "COMPLETED" })
      toast.info("Completed queue jobs cleared.")
      loadQueueJobs()
      loadStats()
    } catch (err: any) {
      toast.error(err.message || "Failed to clear completed jobs")
    }
  }

  // Reboot Application Process (Admin Only)
  const handleRebootServer = async () => {
    const confirmed = await modalConfirm({
      title: "Reboot wa-main Application",
      message: "Are you sure you want to reboot the wa-main application process? This will restart the engine, reconnect sessions cleanly, and immediately free up V8 memory.",
      type: "danger",
      confirmText: "Reboot Now",
    })
    if (!confirmed) return

    setRebooting(true)
    toast.info("Reboot initiated. Restarting application process...")

    try {
      await api.post("/dashboard/reboot")
    } catch {
      // Expected network disconnect while server restarts
    }

    let sec = 4
    const interval = setInterval(() => {
      if (sec <= 0) {
        clearInterval(interval)
        window.location.reload()
      } else {
        toast.info(`Server is coming back online... Reloading in ${sec}s`)
        sec--
      }
    }, 1000)
  }

  // Quick Create Session
  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newSessName.trim()) return

    setCreatingSession(true)
    try {
      await api.post("/sessions", {
        name: newSessName.trim(),
        webhookUrl: newSessWebhook.trim() || undefined,
      })
      toast.success(`Session '${newSessName}' initialized!`)
      setShowCreateModal(false)
      setNewSessName("")
      setNewSessWebhook("")
      loadStats()
    } catch (err: any) {
      toast.error(err.message || "Failed to create session")
    } finally {
      setCreatingSession(false)
    }
  }

  // Copy Session ID
  const copySessionId = (id: string) => {
    navigator.clipboard.writeText(id)
    setCopiedId(id)
    toast.success("Session ID copied to clipboard!")
    setTimeout(() => setCopiedId(null), 2000)
  }

  useEffect(() => {
    loadStats()

    // 5-second interval to update live bandwidth and server resource gauges
    const interval = setInterval(() => {
      loadStats()
    }, 5000)

    // Realtime connection status hook
    const unsub = wsService.on("connection_status", () => {
      loadStats()
    })

    return () => {
      clearInterval(interval)
      unsub()
    }
  }, [])

  useEffect(() => {
    if (showQueueModal) {
      loadQueueJobs()
    }
  }, [queueFilter, showQueueModal])

  // Helpers for system metrics
  const ram = system?.memory || {}
  const ramUsedMb = ram.usedMb !== undefined ? ram.usedMb : Math.max(0, (ram.systemTotalMb || 0) - (ram.systemFreeMb || 0))
  const ramTotalMb = ram.totalMb || ram.systemTotalMb || 1024
  const ramFreeMb = ram.freeMb !== undefined ? ram.freeMb : (ram.systemFreeMb || 0)
  const ramPercent = ram.percent !== undefined ? ram.percent : Math.round((ramUsedMb / ramTotalMb) * 100)

  const disk = system?.disk || {}
  const diskUsedGb = disk.usedGb || 0
  const diskTotalGb = disk.totalGb || 0
  const diskFreeGb = disk.freeGb || 0
  const diskPercent = disk.percent || 0

  const net = system?.network || {}
  const rxTotal = net.rxTotal || "0 MB"
  const txTotal = net.txTotal || "0 MB"
  const rxSpeed = net.rxSpeed || "0 B/s"
  const txSpeed = net.txSpeed || "0 B/s"

  return (
    <div className="space-y-6">
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Activity className="w-5 h-5 text-primary" />
            Dashboard Overview
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            System performance & real-time WhatsApp analytics
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadStats(true)}
            disabled={loading}
            className="text-xs gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
          <Button
            size="sm"
            onClick={() => setShowCreateModal(true)}
            className="text-xs gap-1.5 font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Session</span>
          </Button>
        </div>
      </div>

      {/* Subscription Alert Banners */}
      {subscription && (
        <>
          {subscription.isSuspended && (
            <Card className="border-destructive/40 bg-destructive/10 p-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-destructive/20 text-destructive flex items-center justify-center shrink-0">
                  <Ban className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-destructive flex items-center gap-1.5">
                    <XCircle className="w-4 h-4" /> Account Suspended / Inactive
                  </h4>
                  <p className="text-xs text-foreground">
                    {subscription.reason || "Your account has been suspended or banned."}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Please contact the system administrator to reactivate your access.
                  </p>
                </div>
              </div>
            </Card>
          )}

          {subscription.isExpired && (
            <Card className="border-destructive/40 bg-destructive/10 p-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-destructive/20 text-destructive flex items-center justify-center shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-destructive">
                        {subscription.planName} Expired
                      </h4>
                      <Badge variant="destructive" className="text-[10px]">SERVICES PAUSED</Badge>
                    </div>
                    <p className="text-xs text-foreground">
                      Your trial validity ended on{" "}
                      <strong className="font-mono">{subscription.formattedExpiry}</strong>. WhatsApp message sending, automated AI replies, and background reminder alerts have been temporarily stopped.
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Please upgrade to Pro Plan or contact administrator to reactivate your services immediately.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => setShowUpgradeModal(true)}
                    className="text-xs font-semibold gap-1.5"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Upgrade / Renew
                  </Button>
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="text-xs"
                  >
                    <a
                      href={`https://wa.me/918348273557?text=${encodeURIComponent(
                        `Hello Admin, my WhatsApp API trial expired (User: ${subscription.username || subscription.email}). I want to upgrade to Pro.`
                      )}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <Phone className="w-3.5 h-3.5 text-emerald-500 mr-1" /> Contact Admin
                    </a>
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {!subscription.isAdmin && subscription.daysLeft !== null && subscription.daysLeft <= 2 && !subscription.isExpired && (
            <Card className="border-amber-500/40 bg-amber-500/10 p-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-full bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-amber-500">
                        Free Trial Expiring Soon!
                      </h4>
                      <Badge variant="warning" className="text-[10px] font-mono">
                        {subscription.daysLeft > 0
                          ? `${subscription.daysLeft}d ${subscription.hoursLeft}h left`
                          : `${subscription.totalHoursLeft || subscription.hoursLeft}h left`}
                      </Badge>
                    </div>
                    <p className="text-xs text-foreground">
                      Your trial will expire on{" "}
                      <strong className="font-mono text-amber-500">{subscription.formattedExpiry}</strong>. Upgrade to Pro now to prevent any downtime on your live WhatsApp sessions and bots.
                    </p>
                  </div>
                </div>

                <Button
                  size="sm"
                  onClick={() => setShowUpgradeModal(true)}
                  className="bg-amber-500 hover:bg-amber-600 text-black font-semibold text-xs shrink-0"
                >
                  <Zap className="w-3.5 h-3.5 mr-1.5" />
                  Upgrade to Pro
                </Button>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Subscription Plan Overview Card */}
      {subscription && (
        <Card className="relative overflow-hidden border-border/60 bg-card/60 backdrop-blur-xl shadow-xl">
          <div className="p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border/40 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/30 flex items-center justify-center shadow-sm">
                  <Crown className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                    Current Plan & Subscription
                    <Badge variant="outline" className="text-[10px] font-mono uppercase">
                      {subscription.plan}
                    </Badge>
                  </h3>
                  <p className="text-xs text-muted-foreground">Real-time status & privileges</p>
                </div>
              </div>

              {!subscription.isAdmin ? (
                <Button
                  size="sm"
                  onClick={() => setShowUpgradeModal(true)}
                  className="h-8 text-xs font-semibold gap-1.5 bg-amber-500 hover:bg-amber-600 text-black shadow-md shadow-amber-500/20"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{subscription.isExpired ? "Renew Plan" : "Upgrade Plan"}</span>
                </Button>
              ) : (
                <Badge className="bg-primary/20 text-primary border-primary/30 text-[10px] font-mono">
                  ENTERPRISE LIFETIME
                </Badge>
              )}
            </div>

            {/* 3-Step SaaS Onboarding Checklist (Shown to non-admin users until completed or dismissed) */}
      {(() => {
        const hasConnected = sessions.some((s) => s.status === "CONNECTED")
        const hasAiConfigured = sessions.some((s) => Boolean((s.gemini_api_key && s.gemini_api_key.trim()) || (s.custom_prompt && s.custom_prompt.trim())))
        const hasHumanAgent = sessions.some((s) => Boolean(s.human_agent_phone && s.human_agent_phone.trim()))
        const completedCount = [hasConnected, hasAiConfigured, hasHumanAgent].filter(Boolean).length

        if (subscription?.isAdmin || hideOnboarding || completedCount === 3) return null

        const steps = [
          {
            done: hasConnected,
            title: "1. Connect WhatsApp",
            desc: "Scan QR or use 8-digit pairing code",
            action: "Go to Sessions",
            icon: Smartphone,
          },
          {
            done: hasAiConfigured,
            title: "2. Add Gemini Key & Prompt",
            desc: "Set your AI persona & business rules",
            action: "Configure AI",
            icon: Sparkles,
          },
          {
            done: hasHumanAgent,
            title: "3. Human Agent Handoff",
            desc: "Add WhatsApp no(s) for lead alerts",
            action: "Set Agent No",
            icon: Phone,
          },
        ]

        return (
          <Card className="border-emerald-500/30 bg-gradient-to-br from-emerald-500/10 via-card/80 to-card/60 backdrop-blur-xl shadow-lg">
            <div className="p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                      Quick Start Setup Guide
                      <Badge variant="outline" className="text-[10px] font-mono border-emerald-500/40 text-emerald-400">
                        {completedCount}/3 Completed
                      </Badge>
                    </h3>
                    <p className="text-xs text-muted-foreground">Complete these steps to launch your WhatsApp AI assistant</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setHideOnboarding(true)
                    try { localStorage.setItem("wa_hide_onboarding", "1") } catch {}
                  }}
                  className="text-muted-foreground hover:text-foreground p-1 rounded-md transition-colors"
                  title="Dismiss checklist"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {steps.map((step) => {
                  const Icon = step.icon
                  return (
                    <div
                      key={step.title}
                      onClick={() => navigate("/sessions")}
                      className={`p-3 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-2.5 ${
                        step.done
                          ? "border-emerald-500/30 bg-emerald-500/5"
                          : "border-border/60 bg-background/50 hover:border-emerald-500/40"
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className={`mt-0.5 shrink-0 ${step.done ? "text-emerald-400" : "text-muted-foreground"}`}>
                          {step.done ? <CheckCircle2 className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0">
                          <div className={`text-xs font-bold truncate ${step.done ? "line-through text-muted-foreground" : "text-foreground"}`}>
                            {step.title}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">{step.desc}</div>
                        </div>
                      </div>
                      {!step.done && (
                        <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </Card>
        )
      })()}

      {/* 4 Metrics Box: Tier, Status, Expires On, Validity Remaining */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl border border-border/50 bg-background/50 flex flex-col justify-between">
                <span className="text-[10px] font-bold text-muted-foreground uppercase font-mono tracking-wider">
                  Subscription Tier
                </span>
                <div className="mt-2">
                  <span className="font-bold text-sm text-foreground block truncate">
                    {subscription.isAdmin ? "Administrator" : subscription.planName}
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    Tier: {subscription.plan?.toUpperCase()}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-border/50 bg-background/50 flex flex-col justify-between">
                <span className="text-[10px] font-bold text-muted-foreground uppercase font-mono tracking-wider">
                  Account Status
                </span>
                <div className="mt-2 flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      subscription.isExpired || subscription.isSuspended
                        ? "bg-destructive"
                        : "bg-emerald-500 animate-pulse"
                    }`}
                  />
                  <span className="font-bold text-xs capitalize text-foreground">
                    {subscription.isExpired
                      ? "Expired"
                      : subscription.isSuspended
                      ? "Suspended"
                      : "Active & Verified"}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-border/50 bg-background/50 flex flex-col justify-between">
                <span className="text-[10px] font-bold text-muted-foreground uppercase font-mono tracking-wider">
                  Expires On (IST)
                </span>
                <div className="mt-2">
                  <span className="font-bold text-xs font-mono text-foreground block truncate">
                    {subscription.formattedExpiry || "Never (Lifetime)"}
                  </span>
                  <span className="text-[10px] text-muted-foreground font-mono">Asia/Kolkata</span>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-border/50 bg-background/50 flex flex-col justify-between">
                <span className="text-[10px] font-bold text-muted-foreground uppercase font-mono tracking-wider">
                  Validity Remaining
                </span>
                <div className="mt-2">
                  <span
                    className={`font-bold text-xs font-mono ${
                      subscription.isAdmin
                        ? "text-emerald-500"
                        : subscription.isExpired
                        ? "text-destructive"
                        : subscription.daysLeft <= 2
                        ? "text-amber-500"
                        : "text-primary"
                    }`}
                  >
                    {subscription.isAdmin
                      ? "Unlimited Access"
                      : subscription.isExpired
                      ? "Expired"
                      : subscription.daysLeft !== null
                      ? `${subscription.daysLeft}d ${subscription.hoursLeft}h left`
                      : "Unlimited"}
                  </span>
                  <span className="text-[10px] text-muted-foreground block font-mono">Auto-synced</span>
                </div>
              </div>
            </div>

            {/* Features Matrix Chips */}
            {subscription.features && (
              <div className="pt-2 border-t border-border/40">
                <div className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2 flex items-center justify-between">
                  <span>Plan Features & Access</span>
                  <span className="text-emerald-500 font-medium">All Capabilities Active</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {subscription.features.map((f: any, idx: number) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg border border-border/40 bg-background/40 flex items-center gap-2 text-xs"
                    >
                      <div className="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0 text-[10px]">
                        <Check className="w-3 h-3" />
                      </div>
                      <div className="truncate">
                        <span className="font-semibold text-foreground block truncate">{f.name}</span>
                        {f.desc && <span className="text-[10px] text-muted-foreground truncate block">{f.desc}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 4 Stat KPI Cards Grid - Scandinavian Left Accent Strip Aesthetic */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Card className="relative overflow-hidden border border-emerald-500/25 bg-card hover:bg-emerald-500/5 transition-all p-4 border-l-4 border-l-[#1f7c5e] dark:border-l-[#44c497] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Total Sessions</span>
            <div className="w-8 h-8 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-foreground mt-2">
            {stats.totalSessions}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">Configured accounts</p>
        </Card>

        <Card className="relative overflow-hidden border border-lime-500/25 bg-card hover:bg-lime-500/5 transition-all p-4 border-l-4 border-l-[#78aa12] dark:border-l-[#a3e635] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Connected</span>
            <div className="w-8 h-8 rounded-full bg-lime-500/15 text-lime-900 dark:text-lime-300 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-foreground mt-2">
            {stats.activeSessions}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-lime-600 dark:bg-lime-400 animate-pulse" /> Online on WhatsApp
          </p>
        </Card>

        <Card className="relative overflow-hidden border border-cyan-500/25 bg-card hover:bg-cyan-500/5 transition-all p-4 border-l-4 border-l-[#088599] dark:border-l-[#22d3ee] shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Messages</span>
            <div className="w-8 h-8 rounded-full bg-cyan-500/15 text-cyan-900 dark:text-cyan-300 flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-foreground mt-2">
            {stats.totalMessages}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">Total messages sent</p>
        </Card>

        <Card
          onClick={() => setShowQueueModal(true)}
          className="relative overflow-hidden border border-amber-500/25 bg-card hover:bg-amber-500/5 transition-all p-4 border-l-4 border-l-[#d97706] dark:border-l-[#fbbf24] shadow-xs cursor-pointer group"
          title="Click to manage queue jobs"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground flex items-center gap-1">
              Queue Jobs <ArrowUpRight className="w-3 h-3 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            </span>
            <div className="w-8 h-8 rounded-full bg-amber-500/15 text-amber-900 dark:text-amber-300 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono text-foreground mt-2">
            {stats.pendingQueueJobs}
          </div>
          <p className="text-[11px] text-muted-foreground mt-1">Pending background tasks</p>
        </Card>
      </div>

      {/* 7-Day Usage & Broadcast Delivery Analytics */}
      {usageData && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/40 pb-3">
            <div>
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <Activity className="w-4 h-4 text-sky-400" />
                7-Day Messaging & AI Usage
              </h3>
              <p className="text-xs text-muted-foreground">
                Daily sent/received messages, AI replies & broadcast delivery rate
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="outline" className="font-mono text-[10px] border-emerald-500/30 text-emerald-400">
                Delivery Rate: {usageData.broadcast.deliveryRate}%
              </Badge>
              <Badge variant="outline" className="font-mono text-[10px]">
                Campaigns: {usageData.broadcast.totalCampaigns} ({usageData.broadcast.totalSent} sent / {usageData.broadcast.totalFailed} failed)
              </Badge>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-2 items-end pt-2">
            {(() => {
              const maxVal = Math.max(
                1,
                ...usageData.daily.map((d) => Math.max(d.sent, d.received, d.aiReplies))
              )
              return usageData.daily.map((d) => {
                const sentH = Math.max(4, Math.round((d.sent / maxVal) * 76))
                const recvH = Math.max(4, Math.round((d.received / maxVal) * 76))
                const aiH = Math.max(4, Math.round((d.aiReplies / maxVal) * 76))
                return (
                  <div key={d.date} className="flex flex-col items-center gap-1.5">
                    <div className="w-full h-24 flex items-end justify-center gap-1 bg-muted/20 rounded-lg p-1.5 border border-border/30">
                      <div
                        className="w-2.5 rounded-t bg-emerald-500 transition-all"
                        style={{ height: `${sentH}px` }}
                        title={`Sent: ${d.sent}`}
                      />
                      <div
                        className="w-2.5 rounded-t bg-sky-400 transition-all"
                        style={{ height: `${recvH}px` }}
                        title={`Received: ${d.received}`}
                      />
                      <div
                        className="w-2.5 rounded-t bg-purple-400 transition-all"
                        style={{ height: `${aiH}px` }}
                        title={`AI Replies: ${d.aiReplies}`}
                      />
                    </div>
                    <span className="text-[10px] font-mono text-muted-foreground">{d.label}</span>
                  </div>
                )
              })
            })()}
          </div>

          <div className="flex items-center gap-4 text-[11px] text-muted-foreground pt-1">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> Sent</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-sky-400" /> Received</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs bg-purple-400" /> AI Replies</span>
          </div>
        </Card>
      )}

      {/* Server Resources & Live Bandwidth (Admin & Real-time Metrics) */}
      {system && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/40 pb-3">
            <div>
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <Server className="w-4 h-4 text-emerald-500" />
                Server Resources & Live Bandwidth
              </h3>
              <p className="text-xs text-muted-foreground">
                Real-time CPU, RAM, Disk Storage, and Network I/O metrics
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="text-emerald-500 border-emerald-500/30 text-[10px] font-mono">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1" />
                Server Active
              </Badge>
              {isAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={rebooting}
                  onClick={handleRebootServer}
                  className="h-7 px-2.5 text-xs text-rose-500 border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-400 gap-1.5 font-medium transition-all"
                  title="Reboot / Restart wa-main Application"
                >
                  <Power className={`w-3.5 h-3.5 ${rebooting ? "animate-spin" : ""}`} />
                  <span className="hidden sm:inline">{rebooting ? "Rebooting..." : "Reboot App"}</span>
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={() => loadStats(true)} className="h-7 px-2 text-xs">
                <RefreshCw className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. RAM / Memory */}
            <div className="p-3.5 rounded-xl border border-border/50 bg-background/40 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground mb-1">
                  <span className="flex items-center gap-1.5">
                    <Zap className="w-3.5 h-3.5 text-primary" /> RAM (Memory)
                  </span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {ramPercent}%
                  </Badge>
                </div>
                <div className="text-xl font-bold font-mono text-primary mt-1">
                  {ramUsedMb} MB
                </div>
                <div className="text-[11px] text-muted-foreground font-mono">Total: {ramTotalMb} MB</div>
              </div>
              <div className="mt-3">
                <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden mb-1.5">
                  <div
                    className={`h-full transition-all duration-500 ${
                      ramPercent > 85 ? "bg-destructive" : ramPercent > 70 ? "bg-amber-500" : "bg-primary"
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, ramPercent))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                  <span className="text-emerald-500 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> {ramFreeMb} MB Free
                  </span>
                  <span>Heap: {ram.heapUsedMb || 0} MB</span>
                </div>
              </div>
            </div>

            {/* 2. Disk Storage */}
            <div className="p-3.5 rounded-xl border border-border/50 bg-background/40 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground mb-1">
                  <span className="flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-amber-500" /> Disk Storage
                  </span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {diskPercent}%
                  </Badge>
                </div>
                <div className="text-xl font-bold font-mono text-amber-500 mt-1">
                  {diskUsedGb} GB
                </div>
                <div className="text-[11px] text-muted-foreground font-mono">Total: {diskTotalGb} GB</div>
              </div>
              <div className="mt-3">
                <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden mb-1.5">
                  <div
                    className="h-full bg-amber-500 transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(0, diskPercent))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                  <span className="text-emerald-500 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> {diskFreeGb} GB Free
                  </span>
                  <span>Root (/)</span>
                </div>
              </div>
            </div>

            {/* 3. Bandwidth Traffic */}
            <div className="p-3.5 rounded-xl border border-border/50 bg-background/40 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground mb-1">
                  <span className="flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-sky-500" /> Bandwidth Traffic
                  </span>
                  <Badge variant="outline" className="font-mono text-[9px] text-emerald-500">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1" /> Live
                  </Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <div>
                    <span className="text-[10px] text-muted-foreground block font-mono">DOWNLOAD (IN)</span>
                    <span className="font-bold text-sm font-mono text-emerald-500">{rxTotal}</span>
                    <Badge variant="secondary" className="text-[9px] font-mono mt-0.5 text-emerald-500 inline-flex items-center gap-1">
                      <ArrowDown className="w-2.5 h-2.5" />
                      <span>{rxSpeed}</span>
                    </Badge>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-muted-foreground block font-mono">UPLOAD (OUT)</span>
                    <span className="font-bold text-sm font-mono text-sky-500">{txTotal}</span>
                    <Badge variant="secondary" className="text-[9px] font-mono mt-0.5 text-sky-500 inline-flex items-center gap-1">
                      <ArrowUp className="w-2.5 h-2.5" />
                      <span>{txSpeed}</span>
                    </Badge>
                  </div>
                </div>
              </div>
              <div className="mt-2 pt-2 border-t border-border/40 text-[10px] text-muted-foreground font-mono">
                Network I/O Throughput
              </div>
            </div>

            {/* 4. CPU & Uptime */}
            <div className="p-3.5 rounded-xl border border-border/50 bg-background/40 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-xs font-semibold text-muted-foreground mb-1">
                  <span className="flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-emerald-500" /> System & Uptime
                  </span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {system.nodeVersion || "Node.js"}
                  </Badge>
                </div>
                <div className="text-xl font-bold font-mono text-emerald-500 mt-1">
                  {system.uptimeFormatted || `${system.uptimeSeconds || 0}s`}
                </div>
                <div className="text-[11px] text-muted-foreground font-mono">
                  {system.cpusCount || 1} vCPU Core
                </div>
              </div>
              <div className="mt-3 text-[10px] text-muted-foreground font-mono">
                PM2 Platform Engine
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Active WhatsApp Multi-Device Sessions Grid */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/40 pb-3">
          <div>
            <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-500" />
              Active WhatsApp Sessions
            </h3>
            <p className="text-xs text-muted-foreground">
              Manage multi-device WhatsApp Cloud instances, real-time connection state & live chat
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate("/sessions")}
            className="text-xs gap-1.5 self-start sm:self-auto"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Advanced Manager</span>
          </Button>
        </div>

        {sessions.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground border border-dashed rounded-xl border-border/60">
            <Smartphone className="w-10 h-10 mx-auto text-muted-foreground/30 mb-2" />
            <p className="text-xs font-semibold">No WhatsApp sessions created yet.</p>
            <Button
              size="sm"
              onClick={() => setShowCreateModal(true)}
              className="mt-3 text-xs gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Create First Session
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sessions.map((s) => {
              const rawId = s.session_id || s.sessionId || `session-${s.id}`
              const rawPhone = s.phone_number || s.phoneNumber || ""
              const sessionName = s.name || s.device_pushname || (rawPhone ? `+${String(rawPhone).replace("+", "")}` : rawId)
              const phoneFormatted = rawPhone ? `+${String(rawPhone).replace("+", "")}` : "Pairing required"
              const isConnected = (s.status || "").toUpperCase() === "CONNECTED"
              const platform = s.device_platform || "WhatsApp Multi-Device"
              const initials = sessionName.trim().slice(0, 2).toUpperCase() || "WA"

              return (
                <Card
                  key={rawId}
                  className="p-4 flex flex-col justify-between hover:border-primary/40 transition-colors shadow-sm"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5 truncate">
                        {s.img_url ? (
                          <img
                            src={s.img_url}
                            alt={sessionName}
                            className="w-9 h-9 rounded-full object-cover border border-border shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 flex items-center justify-center font-bold text-xs shrink-0">
                            {initials}
                          </div>
                        )}
                        <div className="truncate">
                          <h4 className="font-bold text-xs text-foreground truncate">{sessionName}</h4>
                          <span className="text-[11px] font-mono text-muted-foreground block truncate">
                            {phoneFormatted}
                          </span>
                        </div>
                      </div>

                      <Badge
                        variant={isConnected ? "default" : "destructive"}
                        className="text-[10px] font-mono shrink-0"
                      >
                        {isConnected ? "CONNECTED" : "OFFLINE"}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[10px] font-mono text-muted-foreground">
                      <span className="px-2 py-0.5 rounded bg-muted/60 border border-border/50">
                        {platform}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-muted/60 border border-border/50 flex items-center gap-1">
                        ID: {rawId}
                        <button
                          onClick={() => copySessionId(rawId)}
                          className="hover:text-foreground transition-colors"
                          title="Copy session ID"
                        >
                          {copiedId === rawId ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 mt-3 border-t border-border/40 flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => navigate(`/live-chat?sessionId=${encodeURIComponent(rawId)}`)}
                      className="flex-1 text-xs h-8 gap-1.5"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Live Chat
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/sessions?sessionId=${encodeURIComponent(rawId)}`)}
                      className="h-8 text-xs"
                      title="Session Configuration"
                    >
                      Settings
                    </Button>
                  </div>
                </Card>
              )
            })}
          </div>
        )}
      </Card>

      {/* Quick Create Session Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-md bg-card shadow-2xl border-border animate-in fade-in zoom-in-95">
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-primary" />
                Create WhatsApp Session
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreateSession} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Session Name *</label>
                  <Input
                    required
                    placeholder="e.g. Main Office Support Line"
                    value={newSessName}
                    onChange={(e) => setNewSessName(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Webhook URL (Optional)</label>
                  <Input
                    type="url"
                    placeholder="https://yourdomain.com/webhook"
                    value={newSessWebhook}
                    onChange={(e) => setNewSessWebhook(e.target.value)}
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" type="submit" disabled={creatingSession}>
                    {creatingSession ? "Creating..." : "Create Session"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Queue Jobs Modal (Background Queue Manager) */}
      {showQueueModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-4xl max-h-[90vh] bg-card shadow-2xl border-border flex flex-col animate-in fade-in zoom-in-95">
            <CardHeader className="border-b border-border/40 py-3 px-5 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-500" />
                  Background Queue Manager
                </CardTitle>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Asynchronous message & delayed job dispatcher
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={loadQueueJobs} className="h-7 text-xs gap-1">
                  <RefreshCw className={`w-3 h-3 ${loadingQueue ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setShowQueueModal(false)} className="h-7 px-2">
                  <X className="w-4 h-4" />
                </Button>
              </div>
            </CardHeader>

            <CardContent className="p-4 space-y-3 flex-1 overflow-y-auto">
              {/* Filter Pills Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(["PENDING", "PROCESSING", "FAILED", "COMPLETED", "ALL"] as const).map((filter) => (
                    <button
                      key={filter}
                      type="button"
                      onClick={() => setQueueFilter(filter)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                        queueFilter === filter
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {filter}
                    </button>
                  ))}
                </div>

                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleClearCompleted}
                  className="h-7 text-xs px-2.5"
                >
                  <Trash2 className="w-3 h-3 mr-1" /> Clear Completed
                </Button>
              </div>

              {/* Table view */}
              <div className="border border-border/60 rounded-xl overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                      <th className="py-2.5 px-3 font-semibold">ID</th>
                      <th className="py-2.5 px-3 font-semibold">Session</th>
                      <th className="py-2.5 px-3 font-semibold">Type</th>
                      <th className="py-2.5 px-3 font-semibold">Recipient / Payload</th>
                      <th className="py-2.5 px-3 font-semibold">Priority</th>
                      <th className="py-2.5 px-3 font-semibold">Scheduled</th>
                      <th className="py-2.5 px-3 font-semibold">Status</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40 font-sans">
                    {loadingQueue ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-muted-foreground">
                          <RefreshCw className="w-5 h-5 animate-spin mx-auto text-primary mb-2" />
                          Loading queue jobs...
                        </td>
                      </tr>
                    ) : queueJobs.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-muted-foreground">
                          <Inbox className="w-8 h-8 mx-auto opacity-30 mb-2" />
                          No {queueFilter.toLowerCase()} jobs in queue.
                        </td>
                      </tr>
                    ) : (
                      queueJobs.map((job) => {
                        let payloadObj: any = {}
                        try {
                          payloadObj = typeof job.payload === "string" ? JSON.parse(job.payload) : job.payload
                        } catch {
                          payloadObj = { raw: job.payload }
                        }
                        const recipient = payloadObj.to || payloadObj.phone || "N/A"
                        const preview = payloadObj.text || payloadObj.caption || JSON.stringify(payloadObj)

                        return (
                          <tr key={job.id} className="hover:bg-muted/30 transition-colors">
                            <td className="py-2.5 px-3 font-mono text-muted-foreground">#{job.id}</td>
                            <td className="py-2.5 px-3 font-mono font-medium text-foreground">{job.session_id}</td>
                            <td className="py-2.5 px-3">
                              <Badge variant="outline" className="text-[10px] font-mono">
                                {job.job_type}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono text-foreground font-semibold text-xs">+{recipient}</div>
                              <div className="text-[11px] text-muted-foreground truncate max-w-xs">{preview}</div>
                            </td>
                            <td className="py-2.5 px-3 font-mono">{job.priority || 0}</td>
                            <td className="py-2.5 px-3 font-mono text-muted-foreground text-[11px]">
                              {job.scheduled_at || job.created_at || "Immediate"}
                            </td>
                            <td className="py-2.5 px-3">
                              <Badge
                                variant={
                                  job.status === "COMPLETED"
                                    ? "default"
                                    : job.status === "FAILED"
                                    ? "destructive"
                                    : "secondary"
                                }
                                className="text-[10px]"
                              >
                                {job.status}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <button
                                onClick={() => handleDeleteJob(job.id)}
                                className="p-1 rounded hover:bg-destructive/10 text-destructive transition-colors"
                                title="Delete job"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
      )}

      {/* Upgrade / Renew Plan Modal */}
      {showUpgradeModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl bg-card shadow-2xl border-border max-h-[90vh] flex flex-col animate-in fade-in zoom-in-95">
            <CardHeader className="border-b border-border/40 py-3 px-5 flex flex-row items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <Crown className="w-5 h-5 text-amber-500" />
                Upgrade or Renew WhatsApp API Plan
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={() => setShowUpgradeModal(false)} className="h-7 px-2">
                <X className="w-4 h-4" />
              </Button>
            </CardHeader>

            <CardContent className="p-5 overflow-y-auto space-y-4">
              <div className="text-center space-y-1">
                <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/30 text-xs">PRO MEMBERSHIP</Badge>
                <h3 className="font-bold text-lg text-foreground">Unlock Unlimited WhatsApp API Power</h3>
                <p className="text-xs text-muted-foreground max-w-md mx-auto">
                  Multi-session support, smart AI voice notes, and dedicated background scheduler.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                {/* Monthly Pro */}
                <div className="p-4 rounded-xl border border-primary/40 bg-background/50 space-y-3 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-primary">Monthly Pro</span>
                      <Badge variant="outline" className="text-[10px]">FLEXIBLE</Badge>
                    </div>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="text-2xl font-bold text-foreground">₹299</span>
                      <span className="text-xs text-muted-foreground font-mono">/ month</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">Or $5 USD / month</p>
                    <ul className="space-y-1.5 text-xs text-foreground mt-3">
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Multi-Session WhatsApp Web
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Gemini AI Voice & Text Auto-reply
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Scheduled Reminders & Alarms
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Bulk Broadcast & Anti-Ban Delay
                      </li>
                    </ul>
                  </div>
                </div>

                {/* Annual Pro */}
                <div className="p-4 rounded-xl border border-amber-500/40 bg-amber-500/5 space-y-3 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-amber-500">Annual Pro</span>
                      <Badge className="bg-amber-500 text-black font-bold text-[9px]">SAVE 20%</Badge>
                    </div>
                    <div className="flex items-baseline gap-1 mt-1">
                      <span className="text-2xl font-bold text-foreground">₹2,899</span>
                      <span className="text-xs text-muted-foreground font-mono">/ year</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">365 Days Uninterrupted Access</p>
                    <ul className="space-y-1.5 text-xs text-foreground mt-3">
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Everything in Monthly Pro
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Priority Queue & Zero Throttle
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Dedicated Priority Support
                      </li>
                      <li className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        Instant Feature Beta Access
                      </li>
                    </ul>
                  </div>
                </div>
              </div>

              {/* Instant WhatsApp Activation Banner */}
              <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0">
                    <Phone className="w-5 h-5" />
                  </div>
                  <div>
                    <h5 className="font-bold text-xs text-foreground">Instant Activation via WhatsApp Admin</h5>
                    <p className="text-[11px] text-muted-foreground">
                      Pay securely via UPI (GPay / PhonePe / Paytm / QR) or PayPal and get activated within 5 minutes.
                    </p>
                  </div>
                </div>

                <Button asChild size="sm" className="bg-emerald-500 hover:bg-emerald-600 text-white shrink-0 font-semibold gap-1.5">
                  <a
                    href={`https://wa.me/918348273557?text=${encodeURIComponent(
                      `Hello Admin, I want to upgrade/renew my WhatsApp API subscription plan. User: ${
                        currentUser?.username || currentUser?.email || "Customer"
                      }, Current Plan: ${subscription?.planName || "Trial"}.`
                    )}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Contact Admin
                  </a>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
