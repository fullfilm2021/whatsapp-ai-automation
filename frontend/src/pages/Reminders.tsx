import { useState, useEffect, useRef } from "react"
import {
  Clock,
  Plus,
  Trash2,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Bell,
  Bed,
  Repeat,
  ListCheck,
  Search,
  Check,
  X,
  Smartphone,
  ShieldCheck,
  UserCheck,
  User,
  Cloud,
  Mic,
  MessageSquare,
  Hourglass,
  Phone
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { getAuthUser } from "@/lib/auth"
import { modalConfirm, modalAlert } from "@/components/ui/modal-alert"
import { DateTimePicker } from "@/components/ui/DateTimePicker"

interface ReminderItem {
  id: number | string
  session_id?: string
  session_name?: string | null
  user_id?: number | string
  user_jid?: string
  phone_number?: string
  display_phone?: string
  task_text: string
  remind_at?: string
  remind_at_ms?: number | string
  formattedIST?: string
  countdown?: string
  isPast?: boolean
  status: "pending" | "triggered" | "completed" | "cancelled"
  is_recurring?: boolean | number
  recurrence_pattern?: string | null
  delivery_mode?: "text" | "voice_note" | string
  created_at?: string
  owner_username?: string | null
  owner_email?: string | null
}

interface ReminderStats {
  total: number
  pending: number
  triggered: number
  completed: number
  cancelled: number
  recurring: number
}

function getDefaultDateTime(): string {
  const now = new Date()
  now.setMinutes(now.getMinutes() + 10)
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, "0")
  const day = String(now.getDate()).padStart(2, "0")
  const hours = String(now.getHours()).padStart(2, "0")
  const mins = String(now.getMinutes()).padStart(2, "0")
  return `${year}-${month}-${day}T${hours}:${mins}`
}

function formatISTFallback(r: ReminderItem): string {
  if (r.formattedIST && r.formattedIST !== "N/A" && r.formattedIST !== "Invalid Date") {
    return r.formattedIST
  }
  const ts = Number(r.remind_at_ms) || (r.remind_at ? new Date(r.remind_at).getTime() : 0)
  if (ts > 0 && !isNaN(ts)) {
    try {
      return new Date(ts).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      })
    } catch {
      return String(r.remind_at || "Scheduled")
    }
  }
  return "Scheduled"
}

export function Reminders() {
  const authUser = getAuthUser()
  const isAdmin = Boolean(authUser && authUser.role === "admin")

  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [stats, setStats] = useState<ReminderStats>({
    total: 0,
    pending: 0,
    triggered: 0,
    completed: 0,
    cancelled: 0,
    recurring: 0,
  })
  const [loading, setLoading] = useState(true)
  const [filterStatus, setFilterStatus] = useState<string>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [sessions, setSessions] = useState<any[]>([])

  // New Reminder Modal
  const [modalOpen, setModalOpen] = useState(false)
  const [formTask, setFormTask] = useState("")
  const [formPhone, setFormPhone] = useState("")
  const [formSession, setFormSession] = useState("default")
  const [formTime, setFormTime] = useState(getDefaultDateTime())
  const [formDeliveryMode, setFormDeliveryMode] = useState("text")
  const [formRecurrence, setFormRecurrence] = useState("none")
  const [creating, setCreating] = useState(false)

  // Snooze Modal
  const [snoozeModalOpen, setSnoozeModalOpen] = useState(false)
  const [snoozeTarget, setSnoozeTarget] = useState<ReminderItem | null>(null)
  const [snoozing, setSnoozing] = useState(false)

  // Action feedback
  const [feedback, setFeedback] = useState<string | null>(null)
  const isMounted = useRef(true)

  useEffect(() => {
    isMounted.current = true
    return () => {
      isMounted.current = false
    }
  }, [])

  // Fetch Sessions
  const fetchSessions = async () => {
    try {
      const res = await api.get("/sessions")
      const list = res.data?.data || res.data?.sessions || (Array.isArray(res.data) ? res.data : [])
      if (Array.isArray(list)) {
        setSessions(list)
      }
    } catch (e) {
      console.warn("Failed to load sessions", e)
    }
  }

  // Load Reminders
  const loadReminders = async (showLoading = true) => {
    if (showLoading) setLoading(true)
    try {
      const params = new URLSearchParams()
      if (filterStatus !== "all") params.append("status", filterStatus)
      if (searchQuery.trim()) params.append("search", searchQuery.trim())

      const url = `/reminders${params.toString() ? `?${params.toString()}` : ""}`
      const res = await api.get(url).catch(() => ({ data: {} }))
      const payload = res.data?.data || res.data || {}

      if (payload.stats) {
        setStats({
          total: Number(payload.stats.total || 0),
          pending: Number(payload.stats.pending || 0),
          triggered: Number(payload.stats.triggered || 0),
          completed: Number(payload.stats.completed || 0),
          cancelled: Number(payload.stats.cancelled || 0),
          recurring: Number(payload.stats.recurring || 0),
        })
      }

      const list: ReminderItem[] = payload.reminders || (Array.isArray(payload) ? payload : [])
      setReminders(list)
    } catch (err: any) {
      console.warn("Failed to load reminders", err)
    } finally {
      if (showLoading) setLoading(false)
    }
  }

  useEffect(() => {
    fetchSessions()
    loadReminders(true)

    // Auto-refresh every 20 seconds to keep live countdowns and statuses current
    const interval = setInterval(() => {
      loadReminders(false)
    }, 20000)

    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    loadReminders(true)
  }, [filterStatus])

  // Search debounce
  useEffect(() => {
    const handler = setTimeout(() => {
      loadReminders(false)
    }, 350)
    return () => clearTimeout(handler)
  }, [searchQuery])

  // Open Create Modal
  const openCreateModal = () => {
    setFormTask("")
    setFormPhone("")
    setFormSession("default")
    setFormTime(getDefaultDateTime())
    setFormDeliveryMode("text")
    setFormRecurrence("none")
    setModalOpen(true)
  }

  // Handle Create Reminder
  const handleCreateReminder = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formTask.trim() || !formPhone.trim() || !formTime) {
      modalAlert({
        title: "Required Fields",
        message: "Please provide a task description, phone number, and scheduled target time.",
        type: "warning",
      })
      return
    }

    setCreating(true)
    const targetTime = formTime.replace("T", " ") + ":00"

    try {
      const res = await api.post("/reminders", {
        sessionId: formSession && formSession !== "undefined" ? formSession : "default",
        phoneNumber: formPhone.trim(),
        taskText: formTask.trim(),
        targetTime,
        isRecurring: formRecurrence !== "none",
        recurrencePattern: formRecurrence !== "none" ? formRecurrence : null,
        deliveryMode: formDeliveryMode,
      })

      setModalOpen(false)
      const scheduledStr = res.data?.data?.formattedIST || formTime
      setFeedback(`Reminder scheduled successfully for ${scheduledStr}!`)
      setTimeout(() => {
        if (isMounted.current) setFeedback(null)
      }, 4000)
      loadReminders(false)
    } catch (err: any) {
      modalAlert({
        title: "Scheduling Failed",
        message: err.response?.data?.message || err.message || "Failed to create reminder",
        type: "danger",
      })
    } finally {
      setCreating(false)
    }
  }

  // Trigger Reminder Immediately
  const handleTriggerNow = async (r: ReminderItem) => {
    const confirmed = await modalConfirm({
      title: "Trigger Alarm Now?",
      message: `Are you sure you want to send this reminder alarm immediately to "${r.display_phone || r.phone_number || r.user_jid}" via WhatsApp?`,
      confirmText: "Yes, Send Now",
      type: "warning",
    })
    if (!confirmed) return

    try {
      await api.post(`/reminders/${r.id}/trigger`)
      setFeedback("Reminder alarm delivered instantly to WhatsApp!")
      setTimeout(() => {
        if (isMounted.current) setFeedback(null)
      }, 3500)
      loadReminders(false)
    } catch (err: any) {
      modalAlert({
        title: "Trigger Failed",
        message: err.response?.data?.message || err.message || "Could not trigger reminder",
        type: "danger",
      })
    }
  }

  // Open Snooze Modal
  const openSnoozeModal = (r: ReminderItem) => {
    setSnoozeTarget(r)
    setSnoozeModalOpen(true)
  }

  // Execute Snooze
  const executeSnooze = async (minutes: number) => {
    if (!snoozeTarget) return
    setSnoozing(true)
    try {
      await api.post(`/reminders/${snoozeTarget.id}/snooze`, { minutes })
      setSnoozeModalOpen(false)
      setFeedback(`Reminder snoozed for ${minutes} minutes.`)
      setTimeout(() => {
        if (isMounted.current) setFeedback(null)
      }, 3500)
      loadReminders(false)
    } catch (err: any) {
      modalAlert({
        title: "Snooze Failed",
        message: err.response?.data?.message || err.message || "Could not snooze reminder",
        type: "danger",
      })
    } finally {
      setSnoozing(false)
    }
  }

  // Toggle Completed / Pending Status
  const handleToggleStatus = async (r: ReminderItem) => {
    const nextStatus = r.status === "completed" ? "pending" : "completed"
    try {
      await api.patch(`/reminders/${r.id}/status`, { status: nextStatus })
      setFeedback(`Reminder marked as ${nextStatus}!`)
      setTimeout(() => {
        if (isMounted.current) setFeedback(null)
      }, 3000)
      loadReminders(false)
    } catch (err: any) {
      modalAlert({
        title: "Update Failed",
        message: err.response?.data?.message || err.message || "Could not update status",
        type: "danger",
      })
    }
  }

  // Delete Reminder
  const handleDelete = async (r: ReminderItem) => {
    const confirmed = await modalConfirm({
      title: "Delete Reminder?",
      message: `Are you sure you want to permanently delete this reminder "${r.task_text}"? This action cannot be undone.`,
      confirmText: "Yes, Delete",
      type: "danger",
    })
    if (!confirmed) return

    try {
      await api.delete(`/reminders/${r.id}`)
      setFeedback("Reminder permanently removed.")
      setTimeout(() => {
        if (isMounted.current) setFeedback(null)
      }, 3000)
      loadReminders(false)
    } catch (err: any) {
      modalAlert({
        title: "Delete Failed",
        message: err.response?.data?.message || err.message || "Could not delete reminder",
        type: "danger",
      })
    }
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-500 border border-amber-500/20 shadow-sm">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
                Smart AI Reminders & Alarms
              </h1>
              {isAdmin ? (
                <Badge
                  variant="outline"
                  className="bg-primary/10 text-primary border-primary/25 text-[11px] font-semibold px-2 py-0.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                  Admin View (All Users)
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="bg-emerald-500/10 text-emerald-400 border-emerald-500/25 text-[11px] font-semibold px-2 py-0.5"
                >
                  <UserCheck className="w-3.5 h-3.5 mr-1" />
                  My Reminders
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Natural language scheduling, automated background ticker & WhatsApp alarm delivery.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadReminders(true)}
            disabled={loading}
            className="gap-1.5 text-xs h-9 cursor-pointer"
            title="Refresh List"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>

          <Button
            size="sm"
            onClick={openCreateModal}
            className="gap-1.5 text-xs h-9 bg-amber-600 hover:bg-amber-500 text-white font-bold cursor-pointer shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>New Reminder</span>
          </Button>
        </div>
      </div>

      {/* Global Feedback Banner */}
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2 font-semibold animate-in fade-in-50 duration-150">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* 4 Stat Summary Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        {/* Pending Alarms */}
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Pending Alarms
            </span>
            <span className="text-2xl font-black text-amber-400 font-heading mt-1 block">
              {stats.pending}
            </span>
            <span className="text-[10px] text-muted-foreground">Waiting for scheduled time</span>
          </div>
          <div className="p-3 rounded-xl bg-amber-500/10 text-amber-400">
            <Hourglass className="w-5 h-5" />
          </div>
        </div>

        {/* Triggered / Sent */}
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Triggered / Sent
            </span>
            <span className="text-2xl font-black text-emerald-500 font-heading mt-1 block">
              {stats.triggered}
            </span>
            <span className="text-[10px] text-muted-foreground">Delivered to WhatsApp</span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-500">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        {/* Recurring Rules */}
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Recurring Rules
            </span>
            <span className="text-2xl font-black text-sky-400 font-heading mt-1 block">
              {stats.recurring}
            </span>
            <span className="text-[10px] text-muted-foreground">Daily/Weekly repeat</span>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/10 text-sky-400">
            <Repeat className="w-5 h-5" />
          </div>
        </div>

        {/* Total Reminders */}
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Total Reminders
            </span>
            <span className="text-2xl font-black text-foreground font-heading mt-1 block">
              {stats.total}
            </span>
            <span className="text-[10px] text-muted-foreground">Created in system</span>
          </div>
          <div className="p-3 rounded-xl bg-primary/10 text-primary">
            <ListCheck className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filters & Search Toolbar */}
      <Card className="border-border/60 shadow-sm">
        <CardContent className="p-3 sm:p-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            {/* Status Filter Tabs */}
            <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-xl border border-border/40 overflow-x-auto max-w-full">
              {[
                { id: "all", label: "All", count: stats.total },
                { id: "pending", label: "Pending", count: stats.pending, icon: Hourglass, color: "text-amber-400" },
                { id: "triggered", label: "Triggered", count: stats.triggered, icon: Bell, color: "text-sky-400" },
                { id: "completed", label: "Completed", count: stats.completed, icon: CheckCircle2, color: "text-emerald-400" },
                { id: "cancelled", label: "Cancelled", count: stats.cancelled, icon: X, color: "text-rose-400" },
              ].map((tab) => {
                const IconComponent = tab.icon
                const isActive = filterStatus === tab.id
                return (
                  <button
                    key={tab.id}
                    onClick={() => setFilterStatus(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      isActive
                        ? "bg-amber-500 text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground hover:bg-background/40"
                    }`}
                  >
                    {IconComponent && <IconComponent className={`w-3 h-3 ${isActive ? "text-white" : tab.color}`} />}
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono ${
                        isActive ? "bg-black/20 text-white" : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                )
              })}
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
              <Input
                placeholder="Search task, phone, or JID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8.5 h-9 text-xs bg-background/60"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Reminders Table Card */}
      <Card className="border-border/60 shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-muted/40 border-b border-border/50 text-[11px] font-mono text-muted-foreground uppercase tracking-wider">
                <th className="py-3 px-4" style={{ width: "34%" }}>Task / Purpose</th>
                <th className="py-3 px-4" style={{ width: "22%" }}>Target Contact</th>
                <th className="py-3 px-4" style={{ width: "20%" }}>Scheduled Time (IST)</th>
                <th className="py-3 px-4 text-center" style={{ width: "10%" }}>Delivery Mode</th>
                <th className="py-3 px-4 text-right" style={{ width: "14%" }}>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/30">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-14 text-center text-muted-foreground">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-amber-500" />
                    <span>Loading smart reminders...</span>
                  </td>
                </tr>
              ) : reminders.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-14 text-center text-muted-foreground space-y-2">
                    <Clock className="w-8 h-8 mx-auto opacity-30 text-amber-500" />
                    <div className="font-semibold text-foreground text-sm">No reminders found</div>
                    <div className="text-xs text-muted-foreground">
                      Create one with the "+ New Reminder" button above!
                    </div>
                  </td>
                </tr>
              ) : (
                reminders.map((r) => {
                  const isPending = r.status === "pending"
                  const targetTimeMs = Number(r.remind_at_ms) || (r.remind_at ? new Date(r.remind_at).getTime() : 0)
                  const isPast = r.isPast || (targetTimeMs > 0 && targetTimeMs < Date.now())
                  const formattedTimeStr = formatISTFallback(r)

                  return (
                    <tr key={r.id} className="hover:bg-muted/30 transition-colors">
                      {/* Task / Purpose */}
                      <td className="py-3 px-4">
                        <div
                          className="font-bold text-foreground text-sm truncate max-w-xs md:max-w-md"
                          title={r.task_text}
                        >
                          {r.task_text}
                        </div>
                        <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                          {/* Status Badge */}
                          {r.status === "pending" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-ping inline-block mr-0.5" />
                              Pending
                            </span>
                          )}
                          {r.status === "triggered" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                              <Check className="w-3 h-3" />
                              Triggered
                            </span>
                          )}
                          {r.status === "completed" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30">
                              <CheckCircle2 className="w-3 h-3" />
                              Completed
                            </span>
                          )}
                          {r.status === "cancelled" && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border">
                              Cancelled
                            </span>
                          )}

                          {/* Recurring Badge */}
                          {Boolean(r.is_recurring) && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/25">
                              <Repeat className="w-2.5 h-2.5" />
                              {r.recurrence_pattern
                                ? r.recurrence_pattern.charAt(0).toUpperCase() + r.recurrence_pattern.slice(1)
                                : "Daily"}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Target Contact */}
                      <td className="py-3 px-4">
                        <div className="font-mono text-xs font-semibold text-primary flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5 text-emerald-500" />
                          <span>
                            {r.display_phone ||
                              (r.phone_number ? `+${r.phone_number}` : null) ||
                              (r.user_jid && r.user_jid.includes("@lid")
                                ? `LID: ${r.user_jid.split("@")[0]}`
                                : r.user_jid ? `+${r.user_jid.replace("@s.whatsapp.net", "")}` : "Direct Contact")}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5 items-center mt-1.5">
                          {/* Session Badge */}
                          {!r.session_id || r.session_id === "undefined" || r.session_id === "default" ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-md bg-muted text-muted-foreground border border-border/50">
                              <Cloud className="w-3 h-3 text-muted-foreground" />
                              default session
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-md bg-sky-500/10 text-sky-400 border border-sky-500/25 truncate max-w-[170px]"
                              title={r.session_name ? `${r.session_name} (${r.session_id})` : r.session_id}
                            >
                              <Smartphone className="w-3 h-3 text-sky-400 shrink-0" />
                              <span className="truncate">{r.session_name || r.session_id}</span>
                            </span>
                          )}

                          {/* Admin Owner Badge */}
                          {isAdmin && (r.owner_username || r.user_id) && (
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-md bg-primary/10 text-primary border border-primary/25 truncate max-w-[140px]"
                              title={r.owner_email ? `Owner: ${r.owner_email}` : undefined}
                            >
                              <User className="w-3 h-3 text-primary shrink-0" />
                              <span className="truncate">{r.owner_username || `User #${r.user_id}`}</span>
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Scheduled Time (IST) */}
                      <td className="py-3 px-4">
                        <div className="font-semibold text-xs text-foreground">{formattedTimeStr}</div>
                        <div className="mt-1">
                          {isPending ? (
                            isPast ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-400 border border-rose-500/35 animate-pulse">
                                <AlertTriangle className="w-3 h-3" />
                                {r.countdown || "Overdue"}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
                                <Clock className="w-3 h-3" />
                                {r.countdown || "Scheduled"}
                              </span>
                            )
                          ) : null}
                        </div>
                      </td>

                      {/* Delivery Mode */}
                      <td className="py-3 px-4 text-center">
                        {r.delivery_mode === "voice_note" || r.delivery_mode === "voice" ? (
                          <div
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-sky-500/15 text-sky-400 border border-sky-500/30 shadow-xs"
                            title="Spoken Voice Note (TTS)"
                          >
                            <Mic className="w-4 h-4" />
                          </div>
                        ) : (
                          <div
                            className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-muted text-muted-foreground border border-border shadow-xs"
                            title="WhatsApp Text Message"
                          >
                            <MessageSquare className="w-4 h-4" />
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {/* Trigger Now Button */}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleTriggerNow(r)}
                            className="h-8 w-8 p-0 text-emerald-500 hover:text-emerald-400 hover:bg-emerald-500/15 border-emerald-500/30 cursor-pointer"
                            title="Trigger / Deliver Alarm Now via WhatsApp"
                          >
                            <Bell className="w-3.5 h-3.5" />
                          </Button>

                          {/* Snooze Button */}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openSnoozeModal(r)}
                            className="h-8 w-8 p-0 text-sky-400 hover:text-sky-300 hover:bg-sky-500/15 border-sky-500/30 cursor-pointer"
                            title="Snooze / Postpone"
                          >
                            <Bed className="w-3.5 h-3.5" />
                          </Button>

                          {/* Toggle Complete / Pending Button */}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleToggleStatus(r)}
                            className={`h-8 w-8 p-0 cursor-pointer ${
                              r.status === "completed"
                                ? "text-muted-foreground hover:bg-muted"
                                : "text-amber-400 hover:text-amber-300 hover:bg-amber-500/15 border-amber-500/30"
                            }`}
                            title={r.status === "completed" ? "Mark as Pending" : "Mark as Completed"}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </Button>

                          {/* Delete Button */}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleDelete(r)}
                            className="h-8 w-8 p-0 text-rose-400 hover:text-rose-300 hover:bg-rose-500/15 border-rose-500/30 cursor-pointer"
                            title="Delete Reminder"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* CREATE NEW REMINDER MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-lg rounded-2xl shadow-2xl max-h-[92vh] overflow-y-auto animate-in zoom-in-95 duration-150">
            <div className="sticky top-0 bg-card z-10 p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Plus className="w-4 h-4 text-primary" />
                <span>Create AI Smart Reminder</span>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateReminder} className="p-4 sm:p-5 space-y-4 text-xs">
              {/* Task Description */}
              <div className="space-y-1.5">
                <label className="font-semibold text-foreground">Task Description *</label>
                <Input
                  placeholder="e.g. Medicine reminder / Call client regarding invoice"
                  value={formTask}
                  onChange={(e) => setFormTask(e.target.value)}
                  className="h-9 text-xs"
                  required
                />
              </div>

              {/* Phone & Session */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">WhatsApp Number / Phone *</label>
                  <Input
                    placeholder="e.g. 9876543210 or 01712345678"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="h-9 text-xs font-mono"
                    required
                  />
                  <span className="text-[10px] text-muted-foreground block">
                    Supports Indian (+91) and Bangladeshi (+880) numbers
                  </span>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">WA Session</label>
                  <select
                    value={formSession}
                    onChange={(e) => setFormSession(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg bg-background border border-border text-xs font-semibold text-foreground"
                  >
                    <option value="default">Default Active Session</option>
                    {sessions.map((s) => {
                      const sid = s.session_id || s.sessionId || s.id
                      if (!sid || sid === "undefined") return null
                      return (
                        <option key={sid} value={sid}>
                          {s.name || sid} ({s.status || "Active"})
                        </option>
                      )
                    })}
                  </select>
                </div>
              </div>

              {/* Target Time (IST) - Stylish Date & Time Picker */}
              <DateTimePicker
                label="Target Time (IST) *"
                value={formTime}
                onChange={setFormTime}
              />

              {/* Delivery Format & Recurrence Rule */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">Delivery Format</label>
                  <select
                    value={formDeliveryMode}
                    onChange={(e) => setFormDeliveryMode(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg bg-background border border-border text-xs font-semibold text-foreground"
                  >
                    <option value="text">WhatsApp Text Message</option>
                    <option value="voice_note">Spoken Voice Note (TTS)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">Recurrence Rule</label>
                <select
                  value={formRecurrence}
                  onChange={(e) => setFormRecurrence(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-lg bg-background border border-border text-xs font-semibold text-foreground"
                >
                  <option value="none">One-time (No repeat)</option>
                  <option value="daily">Daily (Everyday at same time)</option>
                  <option value="weekly">Weekly (Every week)</option>
                  <option value="monthly">Monthly (Every month)</option>
                </select>
                </div>
              </div>

              <div className="pt-3 border-t border-border/50 flex items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setModalOpen(false)}
                  className="h-9 text-xs cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={creating}
                  className="h-9 text-xs bg-amber-600 hover:bg-amber-500 text-white font-bold cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 mr-1" />
                  {creating ? "Scheduling..." : "Schedule Reminder"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SNOOZE MODAL */}
      {snoozeModalOpen && snoozeTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Bed className="w-4 h-4 text-sky-400" />
                <span>Snooze Reminder</span>
              </div>
              <button
                onClick={() => setSnoozeModalOpen(false)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 text-xs text-center">
              <p className="text-muted-foreground">
                Postpone <strong className="text-foreground">"{snoozeTarget.task_text}"</strong> by:
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { m: 5, label: "+5 Minutes" },
                  { m: 10, label: "+10 Minutes" },
                  { m: 30, label: "+30 Minutes" },
                  { m: 60, label: "+1 Hour" },
                ].map((item) => (
                  <Button
                    key={item.m}
                    variant="outline"
                    disabled={snoozing}
                    onClick={() => executeSnooze(item.m)}
                    className="h-10 text-xs font-semibold hover:bg-amber-500/10 hover:text-amber-400 hover:border-amber-500/40 cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                    <span>{item.label}</span>
                  </Button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
