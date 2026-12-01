import { useState, useEffect, useRef, useCallback } from "react"
import { useSearchParams } from "react-router-dom"
import {
  Brain,
  Search,
  Trash2,
  RotateCw,
  User,
  Bot,
  MessageSquare,
  Users,
  Clock,
  ArrowRight,
  Briefcase,
  Building2,
  FileText,
  Image as ImageIcon,
  Mic,
  Video,
  Paperclip,
  Reply,
  X,
  Sparkles,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  MapPin
} from "lucide-react"
import { api } from "@/lib/api"
import { wsService } from "@/lib/websocket"
import { modalConfirm, modalAlert } from "@/components/ui/modal-alert"
import { WhatsAppMarkdown } from "@/components/chat/WhatsAppMarkdown"
import { GeminiMemoryFacts } from "@/components/chat/GeminiMemoryFacts"

interface SessionOption {
  session_id: string
  name?: string
  phone_number?: string
}

interface ThreadItem {
  phone_number: string
  session_id: string
  session_name?: string
  session_phone?: string
  contact_name?: string
  is_office_customer?: boolean | number
  img_url?: string | null
  last_message?: string
  last_role?: "user" | "model"
  last_activity?: string | number
  message_count?: number
}

interface TimelineMessage {
  id?: string | number
  role: "user" | "model"
  message: string
  message_type?: string
  file_name?: string | null
  mime_type?: string | null
  quoted_message_id?: string | null
  message_id?: string
  session_id?: string
  created_at: string | number
}

interface OfficeCustomerProfile {
  id: string | number
  name: string
  fatherName?: string
  dob?: string
  address?: string
  tags?: string[]
  recentApplications?: string[]
}

interface SummaryData {
  summary?: string | null
  updated_at?: string | null
  officeCustomer?: OfficeCustomerProfile | null
}

// Helpers for Indian Phone & Kolkata DateTime
function formatDisplayPhoneNumber(raw?: string | null): string {
  if (!raw) return ""
  const clean = String(raw).replace(/\D/g, "")
  if (clean.length === 12 && clean.startsWith("91")) {
    return `+91 ${clean.substring(2, 7)} ${clean.substring(7)}`
  }
  if (clean.length === 11 && clean.startsWith("0")) {
    return `+91 ${clean.substring(1, 6)} ${clean.substring(6)}`
  }
  if (clean.length === 10) {
    return `+91 ${clean.substring(0, 5)} ${clean.substring(5)}`
  }
  return clean.startsWith("+") ? clean : `+${clean}`
}

function parseDate(val?: string | number | Date | null): Date | null {
  if (!val) return null
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val
  if (typeof val === "number") return new Date(val)
  let str = String(val).trim()
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}/.test(str)) {
    str = str.replace(" ", "T")
  }
  const d = new Date(str)
  return isNaN(d.getTime()) ? null : d
}

function formatKolkataTime(val?: string | number | Date | null): string {
  const d = parseDate(val)
  if (!d) return ""
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).format(d)
  } catch {
    return d.toLocaleTimeString()
  }
}

function formatKolkataDate(val?: string | number | Date | null): string {
  const d = parseDate(val)
  if (!d) return ""
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(d)
  } catch {
    return d.toLocaleDateString()
  }
}

function formatTimeAgo(val?: string | number | Date | null): string {
  const d = parseDate(val)
  if (!d) return ""
  const seconds = Math.floor((Date.now() - d.getTime()) / 1000)
  if (seconds < 60) return "just now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`
  return formatKolkataDate(d)
}

function renderFormattedMessage(text: string) {
  if (!text) return null
  // Split paragraphs and lines while honoring bold (*text* / **text**), italics (_text_), code (`code`), lists
  const lines = text.split("\n")
  return (
    <div className="space-y-1 text-sm leading-relaxed select-text font-sans">
      {lines.map((line, idx) => {
        if (!line.trim()) return <div key={idx} className="h-1.5" />

        const isBullet = /^[\*\-]\s+(.+)/.test(line)
        const cleanLine = isBullet ? line.replace(/^[\*\-]\s+/, "") : line

        // Inline formatting parser
        const parts = []
        let lastIndex = 0
        const regex = /(\*\*(.*?)\*\*|\*(.*?)\*|_(.*?)_|`([^`]+)`)/g
        let match

        while ((match = regex.exec(cleanLine)) !== null) {
          if (match.index > lastIndex) {
            parts.push(cleanLine.substring(lastIndex, match.index))
          }
          if (match[2]) {
            // **bold**
            parts.push(<strong key={match.index} className="font-bold text-foreground">{match[2]}</strong>)
          } else if (match[3]) {
            // *bold*
            parts.push(<strong key={match.index} className="font-bold text-foreground">{match[3]}</strong>)
          } else if (match[4]) {
            // _italic_
            parts.push(<em key={match.index} className="italic text-foreground/90">{match[4]}</em>)
          } else if (match[5]) {
            // `code`
            parts.push(
              <code key={match.index} className="font-mono text-xs px-1.5 py-0.5 rounded bg-muted text-sky-400 border border-border/40">
                {match[5]}
              </code>
            )
          }
          lastIndex = regex.lastIndex
        }

        if (lastIndex < cleanLine.length) {
          parts.push(cleanLine.substring(lastIndex))
        }

        if (isBullet) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-2">
              <span className="text-primary mt-1 text-xs">•</span>
              <div className="flex-1">{parts.length > 0 ? parts : cleanLine}</div>
            </div>
          )
        }

        return <div key={idx}>{parts.length > 0 ? parts : line}</div>
      })}
    </div>
  )
}

export function ChatMemory() {
  const [searchParams] = useSearchParams()

  // Session & Global State
  const [sessions, setSessions] = useState<SessionOption[]>([])
  const [selectedSession, setSelectedSession] = useState<string>("all")
  const [activeThreadSessionId, setActiveThreadSessionId] = useState<string | null>(null)

  // Stats
  const [stats, setStats] = useState({
    totalMessages: 0,
    totalChats: 0,
    totalSummaries: 0,
  })

  // Threads
  const [threads, setThreads] = useState<ThreadItem[]>([])
  const [loadingThreads, setLoadingThreads] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [directPhone, setDirectPhone] = useState("")

  // Active Selected Conversation
  const [currentPhone, setCurrentPhone] = useState<string>("")
  const [timeline, setTimeline] = useState<TimelineMessage[]>([])
  const [loadingTimeline, setLoadingTimeline] = useState(false)
  const [summaryData, setSummaryData] = useState<SummaryData | null>(null)
  const [loadingSummary, setLoadingSummary] = useState(false)
  const [reSummarizing, setReSummarizing] = useState(false)

  // Timeline auto-scroll ref
  const timelineBottomRef = useRef<HTMLDivElement>(null)
  const timelineContainerRef = useRef<HTMLDivElement>(null)

  // Feedback Notification Toast
  const [toastMsg, setToastMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null)
  const showToast = (type: "success" | "error" | "info", text: string) => {
    setToastMsg({ type, text })
    setTimeout(() => setToastMsg(null), 4000)
  }

  // Load All Sessions
  const loadSessions = async () => {
    try {
      const res = await api.get("/sessions")
      const list = res.data?.sessions || res.data || []
      setSessions(
        list.map((s: any) => ({
          session_id: s.session_id || s.sessionId || s.id,
          name: s.name || s.sessionName || s.session_id,
          phone_number: s.phone_number || s.phoneNumber,
        }))
      )
    } catch (err: any) {
      console.warn("Failed to load sessions:", err.message)
    }
  }

  // Load Memory Stats
  const loadStats = async () => {
    try {
      const res = await api.get("/chat-history/stats")
      const d = res.data || {}
      setStats({
        totalMessages: d.totalMessages || d.total_messages || 0,
        totalChats: d.totalChats || d.total_chats || 0,
        totalSummaries: d.totalSummaries || d.total_summaries || 0,
      })
    } catch (err: any) {
      console.warn("Failed to load stats:", err.message)
    }
  }

  // Load Threads List
  const loadThreads = useCallback(async (customSearch?: string) => {
    setLoadingThreads(true)
    try {
      const params = new URLSearchParams()
      if (selectedSession && selectedSession !== "all") {
        params.append("sessionId", selectedSession)
      }
      const query = customSearch !== undefined ? customSearch : searchQuery
      if (query.trim()) {
        params.append("search", query.trim())
      }

      const res = await api.get(`/chat-history/threads?${params.toString()}`)
      const rawList = res.data || []
      setThreads(rawList)
    } catch (err: any) {
      console.warn("Failed to load threads:", err.message)
    } finally {
      setLoadingThreads(false)
    }
  }, [selectedSession, searchQuery])

  // Select a conversation thread
  const selectThread = (phone: string, session_id?: string) => {
    const cleanPhone = phone.trim()
    setCurrentPhone(cleanPhone)
    const targetSession = session_id && session_id !== "all" ? session_id : null
    setActiveThreadSessionId(targetSession)
    fetchUserHistory(cleanPhone, targetSession || (selectedSession !== "all" ? selectedSession : null))
  }

  // Fetch Conversation History for Phone
  const fetchUserHistory = async (phone: string, sessionId: string | null = null) => {
    if (!phone) return
    setLoadingTimeline(true)
    setTimeline([])
    fetchUserSummary(phone, sessionId)

    try {
      const params = new URLSearchParams()
      const targetSession = sessionId || activeThreadSessionId || (selectedSession !== "all" ? selectedSession : null)
      if (targetSession) {
        params.append("sessionId", targetSession)
      }

      const res = await api.get(`/chat-history/${encodeURIComponent(phone)}?${params.toString()}`)
      const msgs = res.data || []
      setTimeline(msgs)

      // Auto-scroll to bottom
      setTimeout(() => {
        if (timelineContainerRef.current) {
          timelineContainerRef.current.scrollTop = timelineContainerRef.current.scrollHeight
        }
      }, 100)
    } catch (err: any) {
      console.warn("Failed to load user history:", err.message)
    } finally {
      setLoadingTimeline(false)
    }
  }

  // Fetch AI Profile Summary & Office Profile
  const fetchUserSummary = async (phone: string, sessionId: string | null = null) => {
    if (!phone) return
    setLoadingSummary(true)
    try {
      const params = new URLSearchParams()
      const targetSession = sessionId || activeThreadSessionId || (selectedSession !== "all" ? selectedSession : null)
      if (targetSession) {
        params.append("sessionId", targetSession)
      }

      const res = await api.get(`/chat-history/summary/${encodeURIComponent(phone)}?${params.toString()}`)
      setSummaryData(res.data || null)
    } catch (err: any) {
      console.warn("Failed to load summary:", err.message)
      setSummaryData(null)
    } finally {
      setLoadingSummary(false)
    }
  }

  // Lazy DP Fetching
  const fetchProfilePicture = async (phone: string, sessId: string | null) => {
    const cleanDigits = phone.replace(/\D/g, "")
    if (cleanDigits.length < 10) return
    const targetSession = sessId || (selectedSession !== "all" ? selectedSession : null) || (sessions[0]?.session_id)
    if (!targetSession) return

    try {
      const jid = `${cleanDigits}@s.whatsapp.net`
      const res = await api.get(`/contacts/${encodeURIComponent(targetSession)}/${encodeURIComponent(jid)}/profile-picture`)
      if (res.data && res.data.profilePictureUrl) {
        const freshUrl = res.data.profilePictureUrl
        setThreads((prev) =>
          prev.map((t) => {
            const tClean = String(t.phone_number || "").replace(/\D/g, "")
            if (tClean === cleanDigits || tClean.slice(-10) === cleanDigits.slice(-10)) {
              return { ...t, img_url: freshUrl }
            }
            return t
          })
        )
      }
    } catch {
      // Ignore lazy DP fetch errors
    }
  }

  // Re-Summarize AI Profile
  const handleReSummarize = async () => {
    if (!currentPhone) return
    setReSummarizing(true)
    const targetSession = activeThreadSessionId || (selectedSession !== "all" ? selectedSession : null)

    try {
      const res = await api.post(`/chat-history/summarize/${encodeURIComponent(currentPhone)}`, {
        sessionId: targetSession,
      })

      if (res.data && res.data.summary) {
        setSummaryData((prev) => ({
          ...(prev || {}),
          summary: res.data.summary,
          updated_at: new Date().toISOString(),
        }))
        showToast("success", "AI Profile summary generated successfully!")
      } else {
        showToast("info", "Summary generation completed.")
      }
      loadStats()
    } catch (err: any) {
      modalAlert({
        title: "AI Synthesis Error",
        message: err.message || "Failed to generate AI summary.",
        type: "danger",
      })
    } finally {
      setReSummarizing(false)
    }
  }

  // Delete Memory for Current User
  const handleDeleteUserMemory = async () => {
    if (!currentPhone) return
    const formatted = formatDisplayPhoneNumber(currentPhone)
    const targetSession = activeThreadSessionId || (selectedSession !== "all" ? selectedSession : null)
    const sessionMsg = targetSession ? ` for session [${targetSession}]` : " across all sessions"

    const confirmed = await modalConfirm({
      title: "Delete Chat Memory",
      message: `Are you sure you want to delete conversation memory for ${formatted}${sessionMsg}? This action cannot be undone.`,
      type: "danger",
      confirmText: "Delete Memory",
    })
    if (!confirmed) return

    try {
      const params = new URLSearchParams()
      if (targetSession) params.append("sessionId", targetSession)

      await api.delete(`/chat-history/${encodeURIComponent(currentPhone)}?${params.toString()}`)
      showToast("success", `Memory cleared for ${formatted}`)

      setTimeline([])
      setSummaryData(null)
      loadThreads()
      loadStats()
    } catch (err: any) {
      modalAlert({
        title: "Deletion Error",
        message: err.message || "Failed to delete chat memory.",
        type: "danger",
      })
    }
  }

  // Clear ALL Memory Globally
  const handleClearAllMemory = async () => {
    const confirmed = await modalConfirm({
      title: "Clear ALL Chat Memory",
      message:
        "CRITICAL CAUTION: Are you sure you want to delete ALL persistent conversation memories for ALL contacts across all sessions? This action is permanent.",
      type: "danger",
      confirmText: "Clear All Memory",
    })
    if (!confirmed) return

    try {
      await api.post("/chat-history/clear-all")
      showToast("success", "All persistent conversation memories cleared!")
      setTimeline([])
      setSummaryData(null)
      setCurrentPhone("")
      loadThreads()
      loadStats()
    } catch (err: any) {
      modalAlert({
        title: "Purge Error",
        message: err.message || "Failed to clear all memories.",
        type: "danger",
      })
    }
  }

  // Direct Phone Lookup
  const handleDirectLookup = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = directPhone.replace(/\D/g, "")
    if (!clean) return
    selectThread(clean, selectedSession !== "all" ? selectedSession : undefined)
    setDirectPhone("")
  }

  // Initial Load & URL Param Handling
  useEffect(() => {
    loadSessions()
    loadStats()
    loadThreads()

    const urlPhone = searchParams.get("phone")
    const urlSession = searchParams.get("sessionId")
    if (urlPhone) {
      selectThread(urlPhone, urlSession || undefined)
    }
  }, [])

  // Refetch threads when session filter changes
  useEffect(() => {
    loadThreads()
    if (currentPhone) {
      fetchUserHistory(currentPhone, selectedSession !== "all" ? selectedSession : null)
    }
  }, [selectedSession])

  // Search Debouncing
  useEffect(() => {
    const timer = setTimeout(() => {
      loadThreads(searchQuery)
    }, 300)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Real-Time Live WebSocket Event Listener
  useEffect(() => {
    wsService.connect()

    const unsubMsg = wsService.on("new_chat_message", (data: any) => {
      if (!data) return

      // Update total messages stat
      setStats((prev) => ({ ...prev, totalMessages: prev.totalMessages + 1 }))

      const curClean = currentPhone.replace(/\D/g, "")
      const inClean = String(data.phoneNumber || data.phone_number || "").replace(/\D/g, "")

      const isSessMatch =
        selectedSession === "all" ||
        !data.sessionId ||
        data.sessionId === selectedSession ||
        (activeThreadSessionId && data.sessionId === activeThreadSessionId)

      const isPhoneMatch =
        curClean &&
        inClean &&
        (curClean === inClean || inClean.endsWith(curClean) || curClean.endsWith(inClean))

      if (isSessMatch && isPhoneMatch) {
        const newMsg: TimelineMessage = {
          id: data.id || Math.random(),
          role: data.role === "user" ? "user" : "model",
          message: data.message || "",
          message_type: data.message_type || "text",
          file_name: data.file_name,
          mime_type: data.mime_type,
          quoted_message_id: data.quoted_message_id,
          message_id: data.message_id,
          session_id: data.sessionId || data.session_id,
          created_at: data.created_at || Date.now(),
        }

        setTimeline((prev) => [...prev, newMsg])

        setTimeout(() => {
          if (timelineContainerRef.current) {
            timelineContainerRef.current.scrollTop = timelineContainerRef.current.scrollHeight
          }
        }, 80)
      }

      // Refresh threads list
      loadThreads()
    })

    return () => {
      unsubMsg()
    }
  }, [currentPhone, selectedSession, activeThreadSessionId, loadThreads])

  // Active Thread matching
  const activeThread = threads.find((t) => {
    const tClean = String(t.phone_number || "").replace(/\D/g, "")
    const cClean = currentPhone.replace(/\D/g, "")
    const matchPhone = tClean === cClean || (tClean.length >= 10 && cClean.length >= 10 && tClean.slice(-10) === cClean.slice(-10))
    if (!matchPhone) return false
    if (activeThreadSessionId) return t.session_id === activeThreadSessionId
    return true
  })

  const contactName = activeThread?.contact_name?.trim() || ""
  const displayName = contactName || formatDisplayPhoneNumber(currentPhone)
  const initial = contactName
    ? contactName.charAt(0).toUpperCase()
    : currentPhone.replace(/\D/g, "").slice(-2) || "WA"
  const isOffice = !!activeThread?.is_office_customer
  const imgUrl = activeThread?.img_url

  // Trigger lazy DP fetch when thread is active without DP
  useEffect(() => {
    if (currentPhone && !imgUrl) {
      fetchProfilePicture(currentPhone, activeThreadSessionId)
    }
  }, [currentPhone, imgUrl, activeThreadSessionId])

  return (
    <div className="space-y-5 pb-14 animate-in fade-in-50 duration-200">
      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`fixed top-4 right-4 z-50 px-4 py-2.5 rounded-xl shadow-lg border text-xs font-semibold flex items-center gap-2 animate-in slide-in-from-top-4 duration-200 ${
            toastMsg.type === "success"
              ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
              : toastMsg.type === "error"
              ? "bg-rose-500/15 border-rose-500/30 text-rose-400"
              : "bg-sky-500/15 border-sky-500/30 text-sky-400"
          }`}
        >
          <span>{toastMsg.text}</span>
          <button onClick={() => setToastMsg(null)} className="ml-2 opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/40 pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
              Persistent Chat Memory
            </h1>
            <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              Real-Time Sync
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Isolated Gemini AI conversation transcript memory & persistent profile summaries per session
          </p>
        </div>

        {/* Top Actions: Session Selector & Clear All */}
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={selectedSession}
            onChange={(e) => {
              setSelectedSession(e.target.value)
              setActiveThreadSessionId(e.target.value !== "all" ? e.target.value : null)
            }}
            className="h-9 px-3 rounded-xl bg-card border border-border/60 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-xs min-w-[190px]"
          >
            <option value="all">All WhatsApp Sessions</option>
            {sessions.map((s) => (
              <option key={s.session_id} value={s.session_id}>
                {s.name || s.session_id} {s.phone_number ? `(${formatDisplayPhoneNumber(s.phone_number)})` : ""}
              </option>
            ))}
          </select>

          <button
            onClick={handleClearAllMemory}
            className="h-9 px-3.5 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear All</span>
          </button>
        </div>
      </div>

      {/* Metric Stat Cards (3-Col Row matching views/chat-memory.html) */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {/* Total Messages */}
        <div className="p-3.5 rounded-2xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-muted-foreground block">Total Messages</span>
            <div className="text-2xl font-black text-sky-400 font-heading mt-0.5">
              {stats.totalMessages.toLocaleString()}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-400 flex items-center justify-center shrink-0 border border-sky-500/20">
            <MessageSquare className="w-5 h-5" />
          </div>
        </div>

        {/* Active Contacts */}
        <div className="p-3.5 rounded-2xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-muted-foreground block">Active Contacts</span>
            <div className="text-2xl font-black text-emerald-400 font-heading mt-0.5">
              {stats.totalChats.toLocaleString()}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/20">
            <Users className="w-5 h-5" />
          </div>
        </div>

        {/* AI Profile Summaries */}
        <div className="col-span-2 md:col-span-1 p-3.5 rounded-2xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-muted-foreground block">AI Profile Summaries</span>
            <div className="text-2xl font-black text-amber-400 font-heading mt-0.5">
              {stats.totalSummaries.toLocaleString()}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/20">
            <Brain className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Main Workspace Layout (4 cols Thread List + 8 cols Conversation Timeline & Memory) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Conversations List (4 cols) */}
        <div className="lg:col-span-4 space-y-3">
          <div className="rounded-2xl bg-card border border-border/60 shadow-sm p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                <MessageSquare className="w-4 h-4 text-primary" />
                <span>Conversations ({threads.length})</span>
              </h2>
              <button
                onClick={() => loadThreads()}
                disabled={loadingThreads}
                className="p-1.5 rounded-lg border border-border/40 hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors"
                title="Refresh Conversations"
              >
                <RotateCw className={`w-3.5 h-3.5 ${loadingThreads ? "animate-spin text-primary" : ""}`} />
              </button>
            </div>

            {/* Filter Search Box */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
              <input
                type="text"
                placeholder="Filter phone or message..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-9 pl-9 pr-8 rounded-xl bg-background border border-border/60 text-xs focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Direct Phone Lookup Form */}
            <form onSubmit={handleDirectLookup} className="flex gap-1.5">
              <input
                type="text"
                placeholder="Direct phone lookup..."
                value={directPhone}
                onChange={(e) => setDirectPhone(e.target.value)}
                className="flex-1 h-8 px-3 rounded-xl bg-background border border-border/60 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
              />
              <button
                type="submit"
                className="h-8 px-3 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold flex items-center justify-center transition-colors cursor-pointer shrink-0"
                title="Direct Lookup"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </form>

            {/* Scrollable Threads List */}
            <div className="max-h-[520px] overflow-y-auto space-y-1.5 pr-1 divide-y divide-border/20">
              {loadingThreads ? (
                <div className="py-12 text-center text-xs text-muted-foreground space-y-2">
                  <RotateCw className="w-5 h-5 animate-spin mx-auto text-primary" />
                  <p>Loading conversations...</p>
                </div>
              ) : threads.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground space-y-2">
                  <div className="w-10 h-10 rounded-2xl bg-muted/50 border border-border/40 flex items-center justify-center mx-auto opacity-50">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <p className="text-xs">No active conversation memory found.</p>
                </div>
              ) : (
                threads.map((item) => {
                  const isActive =
                    item.phone_number === currentPhone &&
                    (!activeThreadSessionId || item.session_id === activeThreadSessionId)
                  const cleanDigits = String(item.phone_number || "").replace(/\D/g, "")
                  const formattedPhone = formatDisplayPhoneNumber(item.phone_number)
                  const cName = item.contact_name ? item.contact_name.trim() : ""
                  const dName = cName || formattedPhone
                  const init = cName ? cName.charAt(0).toUpperCase() : cleanDigits.length >= 2 ? cleanDigits.slice(-2) : "WA"
                  const isAi = item.last_role === "model"
                  const timeAgo = formatTimeAgo(item.last_activity)
                  const msgCount = item.message_count || 0
                  const sessBadge = item.session_phone
                    ? formatDisplayPhoneNumber(item.session_phone)
                    : item.session_name || item.session_id.substring(0, 10)
                  const isOfficeCust = !!item.is_office_customer

                  return (
                    <div
                      key={`${item.phone_number}-${item.session_id}`}
                      onClick={() => selectThread(item.phone_number, item.session_id)}
                      className={`p-2.5 rounded-xl cursor-pointer transition-all flex items-center gap-3 border-l-3 ${
                        isActive
                          ? "bg-primary/10 border-l-primary border-t border-r border-b border-primary/20 shadow-xs"
                          : "border-l-transparent hover:bg-muted/40 border-t border-r border-b border-transparent"
                      }`}
                    >
                      {/* Avatar */}
                      <div className="w-10 h-10 rounded-full bg-muted/80 border border-border/60 text-sky-400 font-semibold flex items-center justify-center text-xs shrink-0 overflow-hidden relative">
                        {item.img_url ? (
                          <img
                            src={item.img_url}
                            referrerPolicy="no-referrer"
                            alt={dName}
                            className="w-full h-full object-cover"
                            onError={(e) => {
                              const el = e.target as HTMLImageElement
                              if (el.src && el.src.includes("whatsapp.net") && !el.src.includes("/api/v1/contacts/avatar-proxy")) {
                                el.src = `/api/v1/contacts/avatar-proxy?url=${encodeURIComponent(el.src)}`
                              } else {
                                el.style.display = "none"
                              }
                            }}
                          />
                        ) : (
                          <span className="font-mono">{init}</span>
                        )}
                      </div>

                      {/* Content */}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5 overflow-hidden">
                            <span className="font-bold text-xs text-foreground truncate">{dName}</span>
                            {isOfficeCust && (
                              <span
                                className="px-1 py-0.2 rounded-full text-[9px] bg-primary/20 text-primary border border-primary/30 flex items-center gap-0.5 shrink-0"
                                title="Office CRM Customer"
                              >
                                <Briefcase className="w-2.5 h-2.5" />
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-muted-foreground shrink-0 font-mono">{timeAgo}</span>
                        </div>

                        {cName && (
                          <div className="text-[11px] text-muted-foreground font-mono truncate">
                            {formattedPhone}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 mt-1">
                          <div className="text-[11px] text-muted-foreground truncate flex items-center gap-1 max-w-[170px]">
                            {isAi ? (
                              <Bot className="w-3 h-3 text-emerald-400 shrink-0" />
                            ) : (
                              <User className="w-3 h-3 text-sky-400 shrink-0" />
                            )}
                            <span className="truncate">{item.last_message || "No message text"}</span>
                          </div>
                          <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-muted text-muted-foreground border border-border/40 shrink-0">
                            {msgCount}
                          </span>
                        </div>

                        <div className="mt-1">
                          <span className="inline-block px-1.5 py-0.5 rounded text-[9px] font-mono bg-muted/60 text-sky-400 border border-border/40 truncate max-w-full">
                            {sessBadge}
                          </span>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Active User Banner + CRM Card + AI Summary + Transcript Timeline (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          {currentPhone ? (
            <>
              {/* Active User Header Banner */}
              <div className="rounded-2xl bg-card border border-border/60 shadow-sm p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full bg-muted border border-border/60 text-sky-400 font-bold flex items-center justify-center text-sm shrink-0 overflow-hidden">
                    {imgUrl ? (
                      <img
                        src={imgUrl}
                        referrerPolicy="no-referrer"
                        alt={displayName}
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          const el = e.target as HTMLImageElement
                          if (el.src && el.src.includes("whatsapp.net") && !el.src.includes("/api/v1/contacts/avatar-proxy")) {
                            el.src = `/api/v1/contacts/avatar-proxy?url=${encodeURIComponent(el.src)}`
                          } else {
                            el.style.display = "none"
                          }
                        }}
                      />
                    ) : (
                      <span className="font-mono">{initial}</span>
                    )}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-bold text-foreground font-heading">{displayName}</h2>
                      {isOffice && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-primary/20 text-primary border border-primary/30 flex items-center gap-1">
                          <Briefcase className="w-3 h-3" />
                          <span>Office</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 mt-0.5">
                      {contactName && (
                        <span className="text-xs text-muted-foreground font-mono">
                          {formatDisplayPhoneNumber(currentPhone)}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-muted text-muted-foreground border border-border/40">
                        {activeThreadSessionId
                          ? `Session: ${activeThreadSessionId}`
                          : selectedSession !== "all"
                          ? `Session: ${selectedSession}`
                          : "All WhatsApp Sessions"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Header Action Buttons */}
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleReSummarize}
                    disabled={reSummarizing}
                    className="h-8 px-3 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RotateCw className={`w-3.5 h-3.5 ${reSummarizing ? "animate-spin" : ""}`} />
                    <span>{reSummarizing ? "Generating..." : "Re-Summarize"}</span>
                  </button>

                  <button
                    onClick={handleDeleteUserMemory}
                    className="h-8 px-3 rounded-xl border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Memory</span>
                  </button>
                </div>
              </div>

              {/* Verified Office Portal CRM Profile Card (When linked) */}
              {summaryData?.officeCustomer && (
                <div className="rounded-2xl border-l-4 border-l-sky-500 bg-sky-500/5 border border-sky-500/25 p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-400 flex items-center gap-1.5">
                      <Building2 className="w-4 h-4" />
                      <span>Verified Office Portal CRM Profile</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-sky-500/20 text-sky-300 border border-sky-500/30 font-bold">
                      #{summaryData.officeCustomer.id}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-bold text-foreground">{summaryData.officeCustomer.name}</div>
                      {summaryData.officeCustomer.fatherName && (
                        <div className="text-muted-foreground">
                          Father: {summaryData.officeCustomer.fatherName}
                        </div>
                      )}
                      {summaryData.officeCustomer.dob && (
                        <div className="text-muted-foreground">DOB: {summaryData.officeCustomer.dob}</div>
                      )}
                    </div>
                    {summaryData.officeCustomer.address && (
                      <div className="text-muted-foreground sm:text-right flex items-center gap-1 sm:justify-end">
                        <MapPin className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                        <span>{summaryData.officeCustomer.address}</span>
                      </div>
                    )}
                  </div>

                  {summaryData.officeCustomer.tags && summaryData.officeCustomer.tags.length > 0 && (
                    <div className="pt-2 border-t border-border/40">
                      <div className="text-[11px] font-semibold text-muted-foreground mb-1.5">
                        Enrolled Job & Exam Tags:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {summaryData.officeCustomer.tags.map((t, idx) => (
                          <span
                            key={idx}
                            className="px-2 py-0.5 rounded-md text-[10px] bg-sky-500/10 text-sky-300 border border-sky-500/20 font-medium"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {summaryData.officeCustomer.recentApplications &&
                    summaryData.officeCustomer.recentApplications.length > 0 && (
                      <div className="text-xs text-muted-foreground pt-1">
                        <strong className="text-foreground">Recent Applications:</strong>{" "}
                        {summaryData.officeCustomer.recentApplications.join(" • ")}
                      </div>
                    )}
                </div>
              )}

              {/* Long-Term AI Profile Summary Box (Yellow Accent left border) */}
              <div className="rounded-2xl border-l-4 border-l-amber-500 bg-card border border-border/60 shadow-sm p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-400 flex items-center gap-1.5">
                    <Brain className="w-4 h-4" />
                    <span>Long-Term AI Profile Summary</span>
                  </span>
                  {summaryData?.updated_at && (
                    <span className="text-[10px] font-mono text-muted-foreground">
                      Updated: {formatKolkataDate(summaryData.updated_at)}
                    </span>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-muted/40 border border-border/40 text-xs text-muted-foreground min-h-[60px] max-h-[220px] overflow-y-auto">
                  {loadingSummary ? (
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <RotateCw className="w-3.5 h-3.5 animate-spin text-amber-400" />
                      <span>Loading profile summary...</span>
                    </div>
                  ) : summaryData?.summary ? (
                    <div className="text-foreground leading-relaxed">
                      <GeminiMemoryFacts
                        summary={summaryData.summary}
                        officeCustomer={summaryData.officeCustomer}
                        className="bg-transparent border-0 p-0 shadow-none"
                      />
                    </div>
                  ) : (
                    <div className="text-muted-foreground italic flex items-center justify-between">
                      <span>No long-term summary generated yet for this session. Click &quot;Re-Summarize&quot; above.</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Conversation Timeline Card */}
              <div className="rounded-2xl bg-card border border-border/60 shadow-sm p-4 space-y-3">
                <div className="flex items-center justify-between border-b border-border/40 pb-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-emerald-400" />
                    <span>Conversation Transcript</span>
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-muted text-muted-foreground border border-border/40">
                    {timeline.length} messages
                  </span>
                </div>

                {/* Timeline Messages Box */}
                <div
                  ref={timelineContainerRef}
                  className="max-h-[480px] overflow-y-auto space-y-3 p-3 rounded-xl bg-background/80 border border-border/40 scroll-smooth"
                >
                  {loadingTimeline ? (
                    <div className="py-16 text-center text-xs text-muted-foreground space-y-2">
                      <RotateCw className="w-5 h-5 animate-spin mx-auto text-emerald-400" />
                      <p>Loading transcript history...</p>
                    </div>
                  ) : timeline.length === 0 ? (
                    <div className="py-16 text-center text-muted-foreground space-y-2">
                      <div className="w-12 h-12 rounded-2xl bg-muted/40 border border-border/40 flex items-center justify-center mx-auto opacity-50">
                        <MessageSquare className="w-6 h-6" />
                      </div>
                      <p className="text-xs">No conversation memory recorded for {formatDisplayPhoneNumber(currentPhone)}.</p>
                    </div>
                  ) : (
                    timeline.map((msg, index) => {
                      const isUser = msg.role === "user"
                      const timeStr = formatKolkataTime(msg.created_at)
                      const dateStr = formatKolkataDate(msg.created_at)

                      // Media type badge
                      let mediaIcon = null
                      if (msg.message_type && msg.message_type !== "text") {
                        if (msg.message_type === "image") mediaIcon = <ImageIcon className="w-3 h-3 text-amber-400" />
                        else if (msg.message_type === "document") mediaIcon = <FileText className="w-3 h-3 text-sky-400" />
                        else if (msg.message_type === "audio") mediaIcon = <Mic className="w-3 h-3 text-rose-400" />
                        else if (msg.message_type === "video") mediaIcon = <Video className="w-3 h-3 text-primary" />
                        else mediaIcon = <Paperclip className="w-3 h-3 text-muted-foreground" />
                      }

                      return (
                        <div
                          key={msg.id || index}
                          className={`flex ${isUser ? "justify-start" : "justify-end"}`}
                        >
                          <div
                            className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs shadow-xs space-y-1.5 transition-all ${
                              isUser
                                ? "bg-slate-900/90 border border-slate-700/60 text-slate-100 rounded-tl-xs"
                                : "bg-emerald-950/40 border border-emerald-500/30 text-emerald-100 rounded-tr-xs"
                            }`}
                          >
                            {/* Bubble Top Header */}
                            <div className="flex items-center justify-between gap-3 text-[11px] font-semibold border-b border-border/20 pb-1">
                              <span className={`flex items-center gap-1.5 ${isUser ? "text-sky-400" : "text-emerald-400"}`}>
                                {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
                                <span>{isUser ? "Customer" : "Gemini AI"}</span>
                                {msg.message_type && msg.message_type !== "text" && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] bg-muted/60 text-muted-foreground border border-border/30 flex items-center gap-1 uppercase">
                                    {mediaIcon}
                                    <span>{msg.message_type}</span>
                                  </span>
                                )}
                              </span>

                              {msg.session_id && (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-mono bg-muted/60 text-muted-foreground border border-border/30 truncate max-w-[110px]">
                                  {msg.session_id.substring(0, 14)}
                                </span>
                              )}
                            </div>

                            {/* Quoted Message Banner */}
                            {msg.quoted_message_id && (
                              <div className="px-2.5 py-1 rounded bg-muted/40 border-l-2 border-l-muted-foreground text-[10px] font-mono text-muted-foreground flex items-center gap-1.5">
                                <Reply className="w-3 h-3 rotate-180 shrink-0" />
                                <span className="truncate">Quoted ID: {msg.quoted_message_id.substring(0, 20)}...</span>
                              </div>
                            )}

                            {/* Attached File Card */}
                            {msg.file_name && (
                              <div className="p-2 rounded-lg bg-muted/50 border border-border/40 flex items-center gap-2 text-xs">
                                <Paperclip className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                <span className="font-semibold text-foreground truncate flex-1">{msg.file_name}</span>
                                {msg.mime_type && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] bg-muted text-muted-foreground font-mono">
                                    {msg.mime_type}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Message Content with rich WhatsApp formatting */}
                            <div className="text-foreground leading-relaxed break-words">
                              <WhatsAppMarkdown text={msg.message} isOutgoing={msg.role !== "user"} />
                            </div>

                            {/* Footer timestamp */}
                            <div className="flex items-center justify-between gap-2 pt-1 text-[10px] font-mono text-muted-foreground border-t border-border/10">
                              <span className="opacity-50 text-[9px]">
                                {msg.message_id ? `#${msg.message_id.substring(0, 12)}...` : ""}
                              </span>
                              <span>
                                {timeStr} • {dateStr}
                              </span>
                            </div>
                          </div>
                        </div>
                      )
                    })
                  )}
                  <div ref={timelineBottomRef} />
                </div>
              </div>
            </>
          ) : (
            /* Empty State when no conversation is selected */
            <div className="rounded-2xl bg-card border border-border/60 shadow-sm p-12 text-center text-muted-foreground space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-400 flex items-center justify-center mx-auto shadow-sm">
                <Brain className="w-7 h-7" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground font-heading">Select a conversation</h3>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto mt-1">
                  Click on an active conversation from the list on the left, or use the direct phone lookup to inspect Gemini AI memory, CRM profile, and full message timeline.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
export default ChatMemory
