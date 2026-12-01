import { useState, useEffect, useRef } from "react"
import {
  Megaphone,
  Upload,
  FileSpreadsheet,
  Layers,
  Users,
  CheckCircle2,
  AlertCircle,
  Clock,
  Play,
  Pause,
  XCircle,
  RefreshCw,
  Sparkles,
  Smartphone,
  ShieldCheck,
  CheckCheck,
  ChevronRight,
  Shuffle,
  Info,
  Calendar,
  FileText,
  Sliders,
  Check,
  X,
  RotateCcw,
  Eye,
  EyeOff,
  ShieldAlert,
  Send,
  StopCircle,
  Search,
  UserCheck,
  Phone,
  Image as ImageIcon,
  Trash2,
  Plus,
  Dice5,
  Download
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { modalAlert, modalConfirm } from "@/components/ui/modal-alert"

export interface SessionItem {
  id?: string
  sessionId?: string
  session_id?: string
  name?: string
  sessionName?: string
  status?: string
  phoneNumber?: string
  phone_number?: string
}

export interface CampaignItem {
  id: number | string
  title: string
  session_id?: string
  total_recipients: number
  success_count: number
  fail_count: number
  status: "PENDING" | "PROCESSING" | "PAUSED" | "COMPLETED" | "CANCELLED" | "FAILED" | "SCHEDULED" | string
  created_at: string
}

export interface BroadcastContactItem {
  id: number | string
  jid: string
  name?: string | null
  notify_name?: string | null
  verified_name?: string | null
  phone: string
  displayName: string
  is_business?: boolean
  session_id?: string
}

export function Broadcast() {
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [selectedSessions, setSelectedSessions] = useState<string[]>([])
  const [sessionMode, setSessionMode] = useState<"multi" | "single">("multi")
  const [singleSession, setSingleSession] = useState<string>("")
  const [campaignTitle, setCampaignTitle] = useState("")

  // Recipients input mode: File vs Manual vs Choose from Contacts
  const [recipientMode, setRecipientMode] = useState<"file" | "manual" | "contacts">("file")
  const [manualRecipients, setManualRecipients] = useState("")
  const [uploadedFile, setUploadedFile] = useState<File | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  // Contacts Selection State
  const [contactList, setContactList] = useState<BroadcastContactItem[]>([])
  const [contactsLoading, setContactsLoading] = useState(false)
  const [contactsSearch, setContactsSearch] = useState("")
  const [contactSessionFilter, setContactSessionFilter] = useState("all")
  const [contactsFetchLimit, setContactsFetchLimit] = useState(5000)
  const [selectedContactJids, setSelectedContactJids] = useState<Set<string>>(new Set())
  const [contactsFetched, setContactsFetched] = useState(false)

  // Message & Spintax
  const [messageTemplate, setMessageTemplate] = useState(
    "{Hello|Hi|Hey} {{name}}, {we are thrilled to share our latest festival offer with you|check out our exclusive seasonal deals today}! {Best regards|Sincerely}, Team."
  )
  const [showSpintaxTester, setShowSpintaxTester] = useState(true)
  const [testerRerollKey, setTesterRerollKey] = useState(0)

  // Anti-Ban & Pre-check (Verify WhatsApp Registration is always mandatory)
  const checkWhatsApp = true
  const [minDelaySec, setMinDelaySec] = useState(8)
  const [maxDelaySec, setMaxDelaySec] = useState(18)
  const [scheduledAt, setScheduledAt] = useState("")
  const [batchCooldownEnabled, setBatchCooldownEnabled] = useState(false)
  const [batchSize, setBatchSize] = useState(20)
  const [batchCooldownSec, setBatchCooldownSec] = useState(120)

  // Mobile View Tab Switch (Composer vs History)
  const [mobileTab, setMobileTab] = useState<"composer" | "history">("composer")

  // Campaigns & Execution
  const [campaigns, setCampaigns] = useState<CampaignItem[]>([])
  const [loading, setLoading] = useState(false)
  const [actionLoadingId, setActionLoadingId] = useState<string | number | null>(null)
  const [statusFeedback, setStatusFeedback] = useState<{ success: boolean; message: string } | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Random Image Pool (1+ Images)
  const [uploadedMediaFiles, setUploadedMediaFiles] = useState<File[]>([])
  const [mediaPreviewUrls, setMediaPreviewUrls] = useState<string[]>([])
  const [isMediaDragging, setIsMediaDragging] = useState(false)
  const mediaInputRef = useRef<HTMLInputElement>(null)

  // Manage object URLs for image thumbnails preview
  useEffect(() => {
    const urls = uploadedMediaFiles.map((file) => URL.createObjectURL(file))
    setMediaPreviewUrls(urls)
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [uploadedMediaFiles])

  const handleAddMediaFiles = (files: FileList | File[]) => {
    const list = Array.from(files)
    const validImages = list.filter((f) => f.type.startsWith("image/"))
    if (validImages.length === 0) {
      modalAlert({
        title: "Invalid Media Format",
        message: "Please select image files only (JPG, PNG, WEBP, GIF).",
        type: "warning"
      })
      return
    }

    setUploadedMediaFiles((prev) => {
      const combined = [...prev, ...validImages]
      if (combined.length > 10) {
        modalAlert({
          title: "Pool Limit Reached",
          message: "You can add up to 10 images to the random pool. Extra images have been trimmed.",
          type: "warning"
        })
        return combined.slice(0, 10)
      }
      return combined
    })
  }

  const handleRemoveMediaFile = (index: number) => {
    setUploadedMediaFiles((prev) => prev.filter((_, i) => i !== index))
  }

  const handleClearAllMedia = () => {
    setUploadedMediaFiles([])
    if (mediaInputRef.current) {
      mediaInputRef.current.value = ""
    }
  }

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  // Helper to determine online session
  const isSessionOnline = (status?: string) => {
    const s = String(status || "").toUpperCase()
    return s === "CONNECTED" || s === "ONLINE" || s === "OPEN" || s === "READY"
  }

  // 1. Fetch Sessions & Campaign History
  const fetchData = async (showRefreshIndicator = false) => {
    if (showRefreshIndicator) setRefreshing(true)
    try {
      const [sessRes, campRes] = await Promise.all([
        api.get("/sessions"),
        api.get("/broadcast/history")
      ])

      const sList: SessionItem[] =
        sessRes.data?.data ||
        sessRes.data?.sessions ||
        (Array.isArray(sessRes.data) ? sessRes.data : [])
      setSessions(sList)

      const onlineList = sList.filter((s) => isSessionOnline(s.status))
      const onlineIds = onlineList
        .map((s) => s.sessionId || s.session_id || s.id || "")
        .filter(Boolean)

      // Initialize selected sessions if empty
      if (selectedSessions.length === 0 && onlineIds.length > 0) {
        setSelectedSessions(onlineIds)
      }
      if (!singleSession && onlineIds.length > 0) {
        setSingleSession(onlineIds[0])
      }

      const campList: CampaignItem[] = campRes.data?.data || campRes.data || []
      setCampaigns(Array.isArray(campList) ? campList : [])
    } catch (e) {
      console.warn("[Broadcast] Failed to load initial data", e)
    } finally {
      if (showRefreshIndicator) {
        setTimeout(() => setRefreshing(false), 400)
      }
    }
  }

  // Mount & Real-time Live Polling (every 4 seconds)
  useEffect(() => {
    fetchData()
    const interval = setInterval(() => {
      api.get("/broadcast/history")
        .then((res) => {
          const list: CampaignItem[] = res.data?.data || res.data || []
          if (Array.isArray(list)) setCampaigns(list)
        })
        .catch(() => {})
    }, 4000)

    return () => clearInterval(interval)
  }, [])

  // Spintax Client-Side Parser
  const parseSpintaxClient = (
    text: string,
    mockVars: Record<string, string> = { name: "Rahul", phone: "919876543210" }
  ) => {
    if (!text) return ""
    let result = text
    // Replace template variables
    result = result.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) =>
      mockVars[key] !== undefined ? mockVars[key] : match
    )
    // Replace spintax alternatives
    const spinRegex = /\{([^{}]+)\}/g
    let prev
    let iters = 0
    do {
      prev = result
      result = result.replace(spinRegex, (match, choices) => {
        if (choices.includes("|")) {
          const parts = choices.split("|")
          return parts[Math.floor(Math.random() * parts.length)].trim()
        }
        return match
      })
      iters++
    } while (result !== prev && iters < 15)
    return result
  }

  // Mock recipients for 3 simulation variations
  const mockRecipients = [
    { name: "Ananya Sharma", phone: "+91 98765 43210", initial: "A" },
    { name: "Subhasish Roy", phone: "+91 98301 23456", initial: "S" },
    { name: "Priya Patel", phone: "+91 98111 87654", initial: "P" }
  ]

  // Spintax Chip Insertion
  const insertTag = (tag: string) => {
    const textarea = textareaRef.current
    if (!textarea) {
      setMessageTemplate((prev) => prev + tag)
      return
    }
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const text = textarea.value
    const newText = text.substring(0, start) + tag + text.substring(end)
    setMessageTemplate(newText)
    setTimeout(() => {
      textarea.focus()
      textarea.selectionStart = textarea.selectionEnd = start + tag.length
    }, 10)
  }

  // Session Toggle for Multi-Rotate
  const toggleSession = (sid: string) => {
    if (sessionMode === "single") {
      setSingleSession(sid)
    } else {
      if (selectedSessions.includes(sid)) {
        if (selectedSessions.length > 1) {
          setSelectedSessions(selectedSessions.filter((s) => s !== sid))
        }
      } else {
        setSelectedSessions([...selectedSessions, sid])
      }
    }
  }

  // Select all / clear online sessions
  const selectAllSessions = (checked: boolean) => {
    if (checked) {
      const onlineIds = sessions
        .filter((s) => isSessionOnline(s.status))
        .map((s) => s.sessionId || s.session_id || s.id || "")
        .filter(Boolean)
      setSelectedSessions(onlineIds)
    } else {
      setSelectedSessions([])
    }
  }

  // File Drag & Drop Handling
  const handleFileDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragging(false)
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      setUploadedFile(e.dataTransfer.files[0])
    }
  }

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setUploadedFile(e.target.files[0])
    }
  }

  // Fetch Contacts for Broadcast
  const fetchBroadcastContacts = async (filterSession = "all", limit = contactsFetchLimit) => {
    setContactsLoading(true)
    try {
      const endpoint =
        filterSession && filterSession !== "all"
          ? `/contacts?sessionId=${encodeURIComponent(filterSession)}&limit=${limit}`
          : `/contacts?limit=${limit}`
      const res = await api.get(endpoint)
      const rawList = res.data?.data || (Array.isArray(res.data) ? res.data : [])

      const seen = new Set<string>()
      const parsed: BroadcastContactItem[] = []

      for (const c of rawList) {
        const rawJid = c.jid || ""
        if (!rawJid || rawJid.endsWith("@g.us") || rawJid.endsWith("@broadcast") || rawJid.endsWith("@newsletter")) {
          continue
        }
        const phone = rawJid.split("@")[0].replace(/[^0-9]/g, "")
        if (!phone || phone.length < 8) continue

        if (seen.has(phone)) continue
        seen.add(phone)

        const displayName =
          (c.notify_name && c.notify_name.trim()) ||
          (c.name && c.name.trim()) ||
          (c.verified_name && c.verified_name.trim()) ||
          `+${phone}`

        parsed.push({
          id: c.id || rawJid,
          jid: rawJid,
          name: c.name || null,
          notify_name: c.notify_name || null,
          verified_name: c.verified_name || null,
          phone,
          displayName,
          is_business: Boolean(c.is_business),
          session_id: c.session_id || ""
        })
      }

      setContactList(parsed)
      setContactsFetched(true)
    } catch (err) {
      console.warn("[Broadcast] Failed to load contacts", err)
    } finally {
      setContactsLoading(false)
    }
  }

  // Load contacts when user switches to "contacts" mode for the first time
  useEffect(() => {
    if (recipientMode === "contacts" && !contactsFetched) {
      fetchBroadcastContacts(contactSessionFilter)
    }
  }, [recipientMode, contactsFetched])

  const handleContactSessionChange = (newSession: string) => {
    setContactSessionFilter(newSession)
    fetchBroadcastContacts(newSession)
  }

  // Filtered contacts based on search query
  const filteredContacts = contactList.filter((c) => {
    if (!contactsSearch.trim()) return true
    const q = contactsSearch.toLowerCase().trim()
    return c.displayName.toLowerCase().includes(q) || c.phone.includes(q)
  })

  const isAllFilteredSelected =
    filteredContacts.length > 0 &&
    filteredContacts.every((c) => selectedContactJids.has(c.jid))

  const handleToggleSelectAllContacts = () => {
    const next = new Set(selectedContactJids)
    if (isAllFilteredSelected) {
      filteredContacts.forEach((c) => next.delete(c.jid))
    } else {
      filteredContacts.forEach((c) => next.add(c.jid))
    }
    setSelectedContactJids(next)
  }

  const handleToggleContact = (jid: string) => {
    const next = new Set(selectedContactJids)
    if (next.has(jid)) {
      next.delete(jid)
    } else {
      next.add(jid)
    }
    setSelectedContactJids(next)
  }

  const handleAppendContactsToManual = () => {
    const selected = contactList.filter((c) => selectedContactJids.has(c.jid))
    if (selected.length === 0) return
    const phones = selected.map((c) => c.phone).join("\n")
    setManualRecipients((prev) => (prev ? `${prev.trim()}\n${phones}` : phones))
    setRecipientMode("manual")
    modalAlert({
      title: "Contacts Imported",
      message: `Appended ${selected.length} phone numbers to manual recipient list.`,
      type: "success"
    })
  }

  // Launch Broadcast Campaign
  const handleLaunchCampaign = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!campaignTitle.trim()) {
      setStatusFeedback({ success: false, message: "Please provide a Campaign Title." })
      return
    }

    const finalSessions =
      sessionMode === "multi"
        ? selectedSessions
        : singleSession
        ? [singleSession]
        : []

    if (finalSessions.length === 0) {
      setStatusFeedback({
        success: false,
        message: "Please select at least one WhatsApp sending session."
      })
      return
    }

    if (!messageTemplate.trim()) {
      setStatusFeedback({ success: false, message: "Message template cannot be blank." })
      return
    }

    if (recipientMode === "file" && !uploadedFile) {
      setStatusFeedback({
        success: false,
        message: "Please select or drop a CSV or Excel contacts file."
      })
      return
    }

    if (recipientMode === "manual" && !manualRecipients.trim()) {
      setStatusFeedback({
        success: false,
        message: "Please paste at least one phone number."
      })
      return
    }

    if (recipientMode === "contacts" && selectedContactJids.size === 0) {
      setStatusFeedback({
        success: false,
        message: "Please select at least one contact from the contacts list."
      })
      return
    }

    setLoading(true)
    setStatusFeedback(null)

    try {
      const safeMinDelay = Math.max(2, Math.min(120, Number(minDelaySec) || 8))
      const safeMaxDelay = Math.max(safeMinDelay, Math.min(120, Number(maxDelaySec) || 18))

      const formData = new FormData()
      formData.append("title", campaignTitle.trim())
      formData.append("template", messageTemplate.trim())
      formData.append("sessionIds", JSON.stringify(finalSessions))
      formData.append("checkWhatsApp", checkWhatsApp ? "true" : "false")
      formData.append("minDelaySec", String(safeMinDelay))
      formData.append("maxDelaySec", String(safeMaxDelay))
      if (scheduledAt) {
        formData.append("scheduledAt", new Date(scheduledAt).toISOString())
      }
      if (batchCooldownEnabled) {
        formData.append("batchSize", String(Math.max(5, Math.min(500, Number(batchSize) || 20))))
        formData.append("batchCooldownSec", String(Math.max(10, Math.min(1800, Number(batchCooldownSec) || 120))))
      }

      if (recipientMode === "file" && uploadedFile) {
        formData.append("contactsFile", uploadedFile)
      } else if (recipientMode === "contacts") {
        const selectedItems = contactList.filter((c) => selectedContactJids.has(c.jid))
        if (selectedItems.length === 0) {
          throw new Error("No contacts selected.")
        }
        const csvContent =
          "phone,name\n" +
          selectedItems
            .map((c) => `${c.phone},${(c.displayName || "Customer").replace(/[,\n\r]/g, " ")}`)
            .join("\n")
        const contactsFile = new File([csvContent], "selected_contacts.csv", { type: "text/csv" })
        formData.append("contactsFile", contactsFile)
      } else {
        // Construct CSV Blob from manual phone numbers
        const numbers = manualRecipients
          .split(/[\n,]/)
          .map((s) => s.trim().replace(/[^0-9]/g, ""))
          .filter((s) => s.length >= 8)

        if (numbers.length === 0) {
          throw new Error("No valid phone numbers found in manual input.")
        }

        const csvContent = "phone,name\n" + numbers.map((p) => `${p},Customer`).join("\n")
        const manualFile = new File([csvContent], "manual_contacts.csv", { type: "text/csv" })
        formData.append("contactsFile", manualFile)
      }

      // Append media files for random pool selection
      if (uploadedMediaFiles.length > 0) {
        uploadedMediaFiles.forEach((file) => {
          formData.append("mediaFiles", file)
        })
      }

      const res = await api.postForm("/broadcast/create", formData)
      const data = res.data?.data || res.data || {}

      setStatusFeedback({
        success: true,
        message: `Campaign #${data.broadcastId || data.id || ""} launched across ${finalSessions.length} session(s)!`
      })

      // Reset form
      setCampaignTitle("")
      setScheduledAt("")
      setUploadedFile(null)
      setUploadedMediaFiles([])
      setManualRecipients("")
      setSelectedContactJids(new Set())
      if (fileInputRef.current) fileInputRef.current.value = ""
      if (mediaInputRef.current) mediaInputRef.current.value = ""

      // Reload campaign history
      await fetchData(false)

      // On mobile view, switch to history tab automatically
      if (window.innerWidth < 1200) {
        setMobileTab("history")
      }
    } catch (err: any) {
      console.error("[Broadcast] Launch Error:", err)
      setStatusFeedback({
        success: false,
        message: err.message || "Failed to launch broadcast campaign."
      })
    } finally {
      setLoading(false)
    }
  }

  const handleDownloadReport = async (id: string | number) => {
    try {
      const token = localStorage.getItem("jwt_token") || localStorage.getItem("token") || ""
      const res = await fetch(`/api/broadcast/${id}/report`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      })
      if (!res.ok) throw new Error("Failed to export report")
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `broadcast_report_${id}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err: any) {
      modalAlert({
        title: "Export Error",
        message: err.message || "Could not download campaign report",
        type: "danger"
      })
    }
  }

  // Campaign Control Actions (Pause / Resume / Cancel)
  const handleCampaignAction = async (
    id: number | string,
    action: "pause" | "resume" | "cancel"
  ) => {
    if (action === "cancel") {
      const ok = await modalConfirm({
        title: "Cancel Broadcast",
        message: `Are you sure you want to terminate Broadcast Campaign #${id}? Any unsent messages will be cancelled immediately.`,
        type: "danger",
        confirmText: "Cancel Broadcast"
      })
      if (!ok) return
    }

    setActionLoadingId(id)
    try {
      await api.post(`/broadcast/${id}/${action}`)
      const campRes = await api.get("/broadcast/history")
      const list = campRes.data?.data || campRes.data || []
      setCampaigns(Array.isArray(list) ? list : [])
    } catch (err: any) {
      modalAlert({
        title: "Campaign Error",
        message: err.message || `Failed to ${action} campaign.`,
        type: "danger"
      })
    } finally {
      setActionLoadingId(null)
    }
  }

  // Stats calculation
  const totalCampaigns = campaigns.length
  const totalSuccess = campaigns.reduce((acc, c) => acc + (c.success_count || 0), 0)
  const totalFailed = campaigns.reduce((acc, c) => acc + (c.fail_count || 0), 0)
  const totalDispatched = totalSuccess + totalFailed
  const successRate = totalDispatched > 0 ? Math.round((totalSuccess / totalDispatched) * 100) : 100
  const activeOnlineCount = sessions.filter((s) => isSessionOnline(s.status)).length

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Hero Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent p-5 sm:p-6 shadow-sm">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="px-2.5 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                Anti-Ban Architecture
              </span>
              <span className="px-2.5 py-0.5 text-[11px] font-mono rounded-full bg-background/60 text-muted-foreground border border-border/40 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse" />
                <span>{activeOnlineCount} Active Session{activeOnlineCount !== 1 ? "s" : ""}</span>
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-foreground font-heading">
              Bulk Broadcast Campaign Manager
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5 max-w-xl">
              High-volume automated messaging with Spintax phrasing randomizer, multi-session rotation, and real-time delivery queue.
            </p>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchData(true)}
            disabled={refreshing}
            className="gap-1.5 text-xs h-9 self-start md:self-auto cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin text-emerald-500" : ""}`} />
            <span>Refresh Engine</span>
          </Button>
        </div>
      </div>

      {/* Quick Metric Stat Cards (4 Columns) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Total Campaigns
            </span>
            <span className="text-2xl font-black text-foreground font-heading mt-1 block">
              {totalCampaigns}
            </span>
            <span className="text-[10px] text-muted-foreground">Historical records</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
            <Megaphone className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Dispatched Msgs
            </span>
            <span className="text-2xl font-black text-sky-400 font-heading mt-1 block">
              {totalDispatched}
            </span>
            <span className="text-[10px] text-muted-foreground">Across all batches</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-400 flex items-center justify-center">
            <Send className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Delivery Rate
            </span>
            <span className="text-2xl font-black text-emerald-400 font-heading mt-1 block">
              {successRate}%
            </span>
            <span className="text-[10px] text-muted-foreground">Success percentage</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Online Sender Nodes
            </span>
            <span className="text-2xl font-black text-amber-400 font-heading mt-1 block">
              {activeOnlineCount} / {sessions.length}
            </span>
            <span className="text-[10px] text-muted-foreground">Available for rotation</span>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center">
            <Smartphone className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Mobile Tab Switcher (Visible on < 1200px) */}
      <div className="flex xl:hidden">
        <div className="w-full grid grid-cols-2 p-1 bg-muted/40 rounded-xl border border-border/50 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setMobileTab("composer")}
            className={`py-2 rounded-lg transition-all ${
              mobileTab === "composer"
                ? "bg-card text-foreground shadow-xs font-bold"
                : "text-muted-foreground"
            }`}
          >
            New Campaign
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("history")}
            className={`py-2 rounded-lg transition-all ${
              mobileTab === "history"
                ? "bg-card text-foreground shadow-xs font-bold"
                : "text-muted-foreground"
            }`}
          >
            Campaign History ({campaigns.length})
          </button>
        </div>
      </div>

      {/* Main Campaign Builder Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Column: Composer Form (7 cols on desktop) */}
        <div className={`xl:col-span-6 space-y-6 ${mobileTab === "composer" ? "block" : "hidden xl:block"}`}>
          <Card className="border-border/60 shadow-md">
            <CardHeader className="p-4 sm:p-5 border-b border-border/40 pb-4">
              <CardTitle className="text-sm font-bold flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-emerald-500" />
                  <span>Create Broadcast Campaign</span>
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  Ready
                </span>
              </CardTitle>
            </CardHeader>

            <CardContent className="p-4 sm:p-5 space-y-5">
              <form onSubmit={handleLaunchCampaign} className="space-y-5">
                {/* 1. Campaign Title */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">
                    Campaign Title <span className="text-destructive">*</span>
                  </label>
                  <Input
                    placeholder="e.g. Festival Mega Offer 2026 - Batch #1"
                    value={campaignTitle}
                    onChange={(e) => setCampaignTitle(e.target.value)}
                    className="h-10 text-xs"
                    required
                  />
                </div>

                {/* 2. Sender Sessions: Multi-Rotate vs Single */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-emerald-500" />
                      <span>WhatsApp Sending Session(s)</span>
                      <span className="text-destructive">*</span>
                    </label>

                    {/* Mode Toggle Switch */}
                    <div className="flex items-center bg-muted/60 p-0.5 rounded-lg border border-border/40 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setSessionMode("multi")}
                        className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                          sessionMode === "multi"
                            ? "bg-emerald-500 text-white shadow-xs font-bold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Multi-Rotate
                      </button>
                      <button
                        type="button"
                        onClick={() => setSessionMode("single")}
                        className={`px-2.5 py-1 rounded-md transition-all cursor-pointer ${
                          sessionMode === "single"
                            ? "bg-emerald-500 text-white shadow-xs font-bold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        Single
                      </button>
                    </div>
                  </div>

                  {sessionMode === "multi" ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground px-1">
                        <span>Active sender pool (round-robin rotation):</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => selectAllSessions(true)}
                            className="text-emerald-500 hover:underline font-semibold cursor-pointer"
                          >
                            Select All
                          </button>
                          <span>•</span>
                          <button
                            type="button"
                            onClick={() => selectAllSessions(false)}
                            className="text-muted-foreground hover:text-foreground cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      {/* Sessions Selectable Cards */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-[170px] overflow-y-auto pr-1">
                        {sessions.length === 0 ? (
                          <div className="col-span-2 text-center py-4 text-xs text-muted-foreground border border-dashed rounded-xl">
                            No WhatsApp sessions found. Please connect an account via Sessions page.
                          </div>
                        ) : (
                          sessions.map((s) => {
                            const sid = s.sessionId || s.session_id || s.id || ""
                            const isSelected = selectedSessions.includes(sid)
                            const online = isSessionOnline(s.status)
                            const label = s.phoneNumber
                              ? `+${s.phoneNumber.replace("+", "")}`
                              : s.name || sid.substring(0, 10)

                            return (
                              <div
                                key={sid}
                                onClick={() => online && toggleSession(sid)}
                                title={online ? "Click to select session" : "Session is offline — reconnect in Sessions page"}
                                className={`p-2.5 rounded-xl border text-xs flex items-center justify-between transition-all ${
                                  !online
                                    ? "opacity-55 cursor-not-allowed bg-muted/20 border-border/30"
                                    : isSelected
                                      ? "bg-emerald-500/10 border-emerald-500/60 shadow-xs cursor-pointer"
                                      : "bg-card/40 border-border/40 hover:bg-muted/30 cursor-pointer"
                                }`}
                              >
                                <div className="flex items-center gap-2 truncate">
                                  <div
                                    className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                                      online
                                        ? "bg-emerald-500/20 text-emerald-400"
                                        : "bg-muted text-muted-foreground"
                                    }`}
                                  >
                                    WA
                                  </div>
                                  <div className="min-w-0">
                                    <div className="font-semibold text-foreground truncate">{label}</div>
                                    <div className="text-[10px] text-muted-foreground font-mono truncate">
                                      {sid.substring(0, 12)}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {online ? (
                                    <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                      ONLINE
                                    </span>
                                  ) : (
                                    <span className="text-[9px] font-bold px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
                                      OFFLINE • RECONNECT
                                    </span>
                                  )}
                                  {isSelected && <Check className="w-3.5 h-3.5 text-emerald-500 ml-1" />}
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  ) : (
                    /* Single Session Dropdown */
                    <select
                      value={singleSession}
                      onChange={(e) => setSingleSession(e.target.value)}
                      className="w-full text-xs font-mono bg-background border border-border/60 rounded-xl px-3 py-2.5 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    >
                      {sessions.map((s) => {
                        const sid = s.sessionId || s.session_id || s.id || ""
                        const online = isSessionOnline(s.status)
                        const label = s.phoneNumber
                          ? `+${s.phoneNumber.replace("+", "")}`
                          : s.name || sid
                        return (
                          <option key={sid} value={sid}>
                            {online ? "●" : "○"} {label} ({sid.substring(0, 10)})
                          </option>
                        )
                      })}
                    </select>
                  )}
                </div>

                {/* 3. Recipients: File Upload vs Manual vs Contacts */}
                <div className="space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                    <label className="text-xs font-semibold text-foreground">
                      Recipients <span className="text-destructive">*</span>
                    </label>

                    <div className="flex items-center gap-1 sm:gap-1.5 text-xs flex-wrap">
                      <button
                        type="button"
                        onClick={() => setRecipientMode("file")}
                        className={`text-xs font-medium cursor-pointer flex items-center gap-1 px-2.5 py-1 rounded-lg transition-all ${
                          recipientMode === "file"
                            ? "bg-emerald-500/15 text-emerald-500 font-bold border border-emerald-500/30"
                            : "text-muted-foreground hover:text-foreground border border-transparent"
                        }`}
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>File (.csv)</span>
                      </button>
                      <span>|</span>
                      <button
                        type="button"
                        onClick={() => setRecipientMode("manual")}
                        className={`text-xs font-medium cursor-pointer flex items-center gap-1 px-2.5 py-1 rounded-lg transition-all ${
                          recipientMode === "manual"
                            ? "bg-emerald-500/15 text-emerald-500 font-bold border border-emerald-500/30"
                            : "text-muted-foreground hover:text-foreground border border-transparent"
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Paste Numbers</span>
                      </button>
                      <span>|</span>
                      <button
                        type="button"
                        onClick={() => {
                          setRecipientMode("contacts")
                          if (!contactsFetched) fetchBroadcastContacts(contactSessionFilter)
                        }}
                        className={`text-xs font-medium cursor-pointer flex items-center gap-1 px-2.5 py-1 rounded-lg transition-all ${
                          recipientMode === "contacts"
                            ? "bg-emerald-500/15 text-emerald-500 font-bold border border-emerald-500/30"
                            : "text-muted-foreground hover:text-foreground border border-transparent"
                        }`}
                      >
                        <Users className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Choose from Contacts</span>
                        {selectedContactJids.size > 0 && (
                          <span className="h-4 min-w-4 px-1 rounded-full text-[10px] bg-emerald-500 text-white font-bold inline-flex items-center justify-center">
                            {selectedContactJids.size}
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  {recipientMode === "file" ? (
                    /* Drag & Drop File Zone */
                    <div
                      onDragOver={(e) => {
                        e.preventDefault()
                        setIsDragging(true)
                      }}
                      onDragLeave={() => setIsDragging(false)}
                      onDrop={handleFileDrop}
                      onClick={() => fileInputRef.current?.click()}
                      className={`border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition-all ${
                        uploadedFile
                          ? "border-emerald-500 bg-emerald-500/5"
                          : isDragging
                          ? "border-emerald-500 bg-emerald-500/10"
                          : "border-border/60 hover:border-emerald-500/50 bg-muted/20"
                      }`}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".csv,.xlsx,.xls"
                        onChange={handleFileSelected}
                        className="hidden"
                      />

                      {uploadedFile ? (
                        <div className="flex items-center justify-center gap-3">
                          <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                          <div className="text-left">
                            <span className="font-bold text-xs text-foreground block truncate max-w-[200px]">
                              {uploadedFile.name}
                            </span>
                            <span className="text-[10px] text-muted-foreground font-mono">
                              {(uploadedFile.size / 1024).toFixed(1)} KB
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setUploadedFile(null)
                              if (fileInputRef.current) fileInputRef.current.value = ""
                            }}
                            className="p-1 rounded hover:bg-muted text-destructive ml-2"
                            title="Remove file"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-1">
                          <Upload className="w-6 h-6 mx-auto text-emerald-500 mb-1" />
                          <div className="text-xs font-semibold text-foreground">
                            Click to browse or drop CSV / Excel file here
                          </div>
                          <p className="text-[10px] text-muted-foreground">
                            Column 1 must contain phone numbers with country code. Extra columns map to &#123;&#123;name&#125;&#125;.
                          </p>
                        </div>
                      )}
                    </div>
                  ) : recipientMode === "contacts" ? (
                    /* Choose from Contacts Card */
                    <div className="border border-border/60 rounded-2xl p-3 bg-muted/10 space-y-3">
                      {/* Contacts Toolbar */}
                      <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center justify-between">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            placeholder="Search contact name or number..."
                            value={contactsSearch}
                            onChange={(e) => setContactsSearch(e.target.value)}
                            className="h-8 pl-8 text-xs bg-background"
                          />
                          {contactsSearch && (
                            <button
                              type="button"
                              onClick={() => setContactsSearch("")}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <select
                            value={contactSessionFilter}
                            onChange={(e) => handleContactSessionChange(e.target.value)}
                            className="h-8 text-[11px] font-mono bg-background border border-border/60 rounded-lg px-2 text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500"
                          >
                            <option value="all">All Sessions ({sessions.length})</option>
                            {sessions.map((s) => {
                              const sid = s.sessionId || s.session_id || s.id || ""
                              const label = s.phoneNumber ? `+${s.phoneNumber.replace("+", "")}` : s.name || sid.substring(0, 10)
                              return (
                                <option key={sid} value={sid}>
                                  {label}
                                </option>
                              )
                            })}
                          </select>

                          <select
                            value={contactsFetchLimit}
                            onChange={(e) => {
                              const newLimit = parseInt(e.target.value, 10) || 5000
                              setContactsFetchLimit(newLimit)
                              fetchBroadcastContacts(contactSessionFilter, newLimit)
                            }}
                            className="h-8 px-2 rounded-lg bg-muted/60 border border-border/60 text-xs font-mono text-foreground focus:outline-none cursor-pointer"
                            title="Contacts Fetch Limit"
                          >
                            <option value={1000}>Limit: 1,000</option>
                            <option value={2500}>Limit: 2,500</option>
                            <option value={5000}>Limit: 5,000</option>
                            <option value={10000}>Limit: 10,000 (All)</option>
                            <option value={20000}>Limit: 20,000 (Max)</option>
                          </select>

                          <button
                            type="button"
                            onClick={() => fetchBroadcastContacts(contactSessionFilter, contactsFetchLimit)}
                            disabled={contactsLoading}
                            className="h-8 px-2.5 rounded-lg border border-border/60 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs cursor-pointer"
                            title="Reload contacts"
                          >
                            <RefreshCw className={`w-3 h-3 ${contactsLoading ? "animate-spin" : ""}`} />
                          </button>
                        </div>
                      </div>

                      {/* Select All & Summary Header */}
                      <div className="flex items-center justify-between text-[11px] px-1 text-muted-foreground">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleToggleSelectAllContacts}
                            className="text-emerald-500 hover:underline font-semibold cursor-pointer flex items-center gap-1"
                          >
                            {isAllFilteredSelected ? "Deselect All" : `Select All (${filteredContacts.length})`}
                          </button>
                          <span>•</span>
                          <span className="font-medium text-foreground">
                            Selected: <span className="text-emerald-500 font-bold">{selectedContactJids.size}</span>
                          </span>
                        </div>
                        <span>Showing {filteredContacts.length} contacts</span>
                      </div>

                      {/* Scrollable Contacts List */}
                      <div className="max-h-[220px] overflow-y-auto space-y-1.5 pr-1 border border-border/40 rounded-xl p-1.5 bg-background/50">
                        {contactsLoading ? (
                          <div className="py-8 text-center text-xs text-muted-foreground flex flex-col items-center justify-center gap-2">
                            <RefreshCw className="w-5 h-5 animate-spin text-emerald-500" />
                            <span>Loading WhatsApp contacts...</span>
                          </div>
                        ) : filteredContacts.length === 0 ? (
                          <div className="py-8 text-center text-xs text-muted-foreground">
                            {contactList.length === 0 ? (
                              <div>
                                <p className="font-semibold text-foreground">No contacts found in database.</p>
                                <p className="text-[11px] mt-0.5 text-muted-foreground">
                                  Contacts are automatically stored when messages are received or synced.
                                </p>
                              </div>
                            ) : (
                              <p>No contacts matching "{contactsSearch}"</p>
                            )}
                          </div>
                        ) : (
                          filteredContacts.map((c) => {
                            const isSelected = selectedContactJids.has(c.jid)
                            return (
                              <div
                                key={c.jid}
                                onClick={() => handleToggleContact(c.jid)}
                                className={`p-2 rounded-xl border text-xs flex items-center justify-between cursor-pointer transition-all ${
                                  isSelected
                                    ? "bg-emerald-500/10 border-emerald-500/50 shadow-2xs"
                                    : "bg-card/60 border-border/30 hover:bg-muted/30"
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => {}}
                                    className="w-4 h-4 rounded text-emerald-500 focus:ring-emerald-500 border-border/60 pointer-events-none"
                                  />
                                  <div className="w-7 h-7 rounded-full bg-emerald-500/15 text-emerald-500 font-bold flex items-center justify-center text-[11px] shrink-0">
                                    {c.displayName.charAt(0).toUpperCase()}
                                  </div>
                                  <div className="truncate">
                                    <div className="font-semibold text-foreground truncate flex items-center gap-1.5">
                                      <span>{c.displayName}</span>
                                      {c.is_business && (
                                        <Badge
                                          variant="outline"
                                          className="text-[9px] px-1 py-0 h-3.5 bg-blue-500/10 text-blue-400 border-blue-500/20"
                                        >
                                          Business
                                        </Badge>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-muted-foreground font-mono">
                                      +{c.phone}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  ) : (
                    /* Manual Numbers Textarea */
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-muted-foreground">
                          Enter numbers with country code (one per line or comma separated):
                        </span>
                        {selectedContactJids.size > 0 && (
                          <button
                            type="button"
                            onClick={handleAppendContactsToManual}
                            className="text-[11px] text-emerald-500 hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Users className="w-3 h-3" />
                            + Insert {selectedContactJids.size} Selected Contacts
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={3}
                        placeholder="Paste phone numbers separated by newlines or commas:&#10;919830000001&#10;919830000002"
                        value={manualRecipients}
                        onChange={(e) => setManualRecipients(e.target.value)}
                        className="w-full text-xs font-mono p-2.5 rounded-xl border border-border/60 bg-background focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  )}
                </div>

                {/* 4. Random Image Pool (1+ Images, Random 1-per-recipient) */}
                <div className="space-y-2.5 p-3.5 rounded-2xl bg-gradient-to-br from-card/90 via-purple-500/5 to-purple-500/10 border border-purple-500/30 shadow-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="w-7 h-7 rounded-lg bg-purple-500/20 text-purple-400 flex items-center justify-center shrink-0">
                        <ImageIcon className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <label className="text-xs font-bold text-foreground">
                            Random Image Pool
                          </label>
                          <Badge
                            variant="outline"
                            className="text-[9px] px-1.5 py-0 h-4 bg-purple-500/10 text-purple-300 border-purple-500/30 flex items-center gap-1 font-semibold"
                          >
                            <Dice5 className="w-2.5 h-2.5" />
                            Anti-Ban Media Hash
                          </Badge>
                        </div>
                        <p className="text-[10px] text-muted-foreground">
                          Upload 1 or more images. Exactly <strong>ONE random image</strong> will be picked from this pool for each recipient.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-auto">
                      {uploadedMediaFiles.length > 0 && (
                        <button
                          type="button"
                          onClick={handleClearAllMedia}
                          className="text-[11px] text-destructive hover:underline cursor-pointer flex items-center gap-1 font-medium"
                        >
                          <Trash2 className="w-3 h-3" />
                          Clear All ({uploadedMediaFiles.length})
                        </button>
                      )}
                      <input
                        ref={mediaInputRef}
                        type="file"
                        multiple
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => e.target.files && handleAddMediaFiles(e.target.files)}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => mediaInputRef.current?.click()}
                        className="h-7 text-xs border-purple-500/40 text-purple-300 hover:bg-purple-500/20 hover:text-white cursor-pointer gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Images ({uploadedMediaFiles.length}/10)</span>
                      </Button>
                    </div>
                  </div>

                  {/* Dropzone area if empty */}
                  {uploadedMediaFiles.length === 0 ? (
                    <div
                      onDragOver={(e) => {
                        e.preventDefault()
                        setIsMediaDragging(true)
                      }}
                      onDragLeave={() => setIsMediaDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault()
                        setIsMediaDragging(false)
                        if (e.dataTransfer.files) handleAddMediaFiles(e.dataTransfer.files)
                      }}
                      onClick={() => mediaInputRef.current?.click()}
                      className={`py-4 px-4 rounded-xl border border-dashed text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-1.5 ${
                        isMediaDragging
                          ? "border-purple-400 bg-purple-500/15"
                          : "border-purple-500/30 bg-purple-500/5 hover:bg-purple-500/10 hover:border-purple-500/50"
                      }`}
                    >
                      <div className="w-8 h-8 rounded-full bg-purple-500/15 text-purple-400 flex items-center justify-center">
                        <Dice5 className="w-4 h-4" />
                      </div>
                      <div className="text-xs font-semibold text-foreground">
                        Drag & drop images here or <span className="text-purple-400 underline">browse files</span>
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Supports JPG, PNG, WEBP, GIF (Optional — leave empty for standard text-only broadcast)
                      </div>
                    </div>
                  ) : (
                    /* Thumbnail Grid */
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 max-h-[220px] overflow-y-auto p-1.5 border border-purple-500/20 rounded-xl bg-background/50">
                        {uploadedMediaFiles.map((file, idx) => {
                          const previewUrl = mediaPreviewUrls[idx]
                          return (
                            <div
                              key={`${file.name}-${idx}`}
                              className="relative group rounded-lg overflow-hidden border border-border/60 bg-card hover:border-purple-500/50 transition-all shadow-2xs"
                            >
                              <div className="relative aspect-video w-full bg-black/40 overflow-hidden flex items-center justify-center">
                                {previewUrl ? (
                                  <img
                                    src={previewUrl}
                                    alt={file.name}
                                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                                  />
                                ) : (
                                  <ImageIcon className="w-6 h-6 text-muted-foreground" />
                                )}
                                <div className="absolute top-1 left-1 px-1.5 py-0.2 rounded bg-black/70 backdrop-blur-xs text-[9px] font-mono text-purple-300 border border-purple-500/30 flex items-center gap-0.5">
                                  <Dice5 className="w-2.5 h-2.5" />#{idx + 1}
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    handleRemoveMediaFile(idx)
                                  }}
                                  className="absolute top-1 right-1 w-5 h-5 rounded-full bg-destructive text-white flex items-center justify-center opacity-80 hover:opacity-100 transition-opacity cursor-pointer shadow-md"
                                  title="Remove image from pool"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                              <div className="p-1.5 text-[10px]">
                                <div className="font-medium text-foreground truncate" title={file.name}>
                                  {file.name}
                                </div>
                                <div className="text-[9px] text-muted-foreground font-mono">
                                  {formatFileSize(file.size)}
                                </div>
                              </div>
                            </div>
                          )
                        })}

                        {uploadedMediaFiles.length < 10 && (
                          <div
                            onClick={() => mediaInputRef.current?.click()}
                            className="aspect-video rounded-lg border border-dashed border-purple-500/30 bg-purple-500/5 hover:bg-purple-500/10 flex flex-col items-center justify-center cursor-pointer transition-all gap-1 text-purple-400"
                          >
                            <Plus className="w-4 h-4" />
                            <span className="text-[10px] font-medium">+ Add More</span>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between text-[10px] text-muted-foreground px-1">
                        <span className="flex items-center gap-1 text-purple-300 font-medium">
                          <CheckCircle2 className="w-3 h-3 text-purple-400" />
                          {uploadedMediaFiles.length === 1
                            ? "1 Image attached (will be sent to all contacts with message caption)"
                            : `${uploadedMediaFiles.length} Images in Pool (1 randomly selected per contact with caption)`}
                        </span>
                        <span>Max 10 images</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* 5. Message Template & Spintax */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-foreground">
                      Message Template & Spintax <span className="text-destructive">*</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => setShowSpintaxTester(!showSpintaxTester)}
                      className={`text-xs px-2.5 py-1 rounded-full border flex items-center gap-1 cursor-pointer transition-all ${
                        showSpintaxTester
                          ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40 font-bold"
                          : "bg-muted/40 text-muted-foreground border-border/40"
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{showSpintaxTester ? "Hide Simulation" : "Test Spintax"}</span>
                    </button>
                  </div>

                  {/* Spintax Quick Chip Buttons */}
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => insertTag("{Hello|Hi|Hey} ")}
                      className="px-2 py-0.5 text-[11px] font-mono rounded-lg bg-muted/60 hover:bg-emerald-500/10 hover:text-emerald-400 border border-border/40 cursor-pointer"
                    >
                      + &#123;Hello|Hi|Hey&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertTag("{{name}} ")}
                      className="px-2 py-0.5 text-[11px] font-mono rounded-lg bg-sky-500/10 text-sky-400 border border-sky-500/20 hover:bg-sky-500/20 cursor-pointer"
                    >
                      + &#123;&#123;name&#125;&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertTag("{{phone}} ")}
                      className="px-2 py-0.5 text-[11px] font-mono rounded-lg bg-sky-500/10 text-sky-400 border border-sky-500/20 hover:bg-sky-500/20 cursor-pointer"
                    >
                      + &#123;&#123;phone&#125;&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertTag("{Dear|Friend|Valued Customer} ")}
                      className="px-2 py-0.5 text-[11px] font-mono rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 cursor-pointer"
                    >
                      + &#123;Salutation&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertTag("{Best regards|Thanks & regards|Sincerely}")}
                      className="px-2 py-0.5 text-[11px] font-mono rounded-lg bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 cursor-pointer"
                    >
                      + &#123;Sign-off&#125;
                    </button>
                  </div>

                  <textarea
                    ref={textareaRef}
                    rows={4}
                    value={messageTemplate}
                    onChange={(e) => setMessageTemplate(e.target.value)}
                    className="w-full text-xs font-mono p-3 rounded-xl border border-border/60 bg-background focus:outline-none focus:ring-1 focus:ring-emerald-500 leading-relaxed"
                    required
                  />

                  {/* Interactive Spintax Simulator: 3 Live WhatsApp Variations */}
                  {showSpintaxTester && (
                    <div className="rounded-2xl border border-emerald-500/30 bg-[#0b141a] overflow-hidden shadow-xl animate-in fade-in-50 duration-200">
                      <div className="p-3 bg-[#111b21] border-b border-white/10 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center text-xs">
                            WA
                          </div>
                          <div>
                            <span className="font-bold text-xs text-white block">
                              Live WhatsApp Simulation
                            </span>
                            <span className="text-[10px] text-zinc-400">
                              Preview dynamic rotation across 3 mock recipients
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => setTesterRerollKey((k) => k + 1)}
                          className="px-2.5 py-1 text-[11px] rounded-lg bg-white/5 hover:bg-emerald-500/10 text-zinc-200 hover:text-emerald-400 border border-white/10 flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Re-roll</span>
                        </button>
                      </div>

                      <div className="p-3.5 space-y-3 bg-[#0c1317]">
                        {mockRecipients.map((rcp, idx) => {
                          const parsedText = parseSpintaxClient(messageTemplate, {
                            name: rcp.name.split(" ")[0],
                            phone: rcp.phone.replace(/[^0-9]/g, "")
                          })
                          const previewImage = mediaPreviewUrls.length > 0
                            ? mediaPreviewUrls[(idx + testerRerollKey) % mediaPreviewUrls.length]
                            : null

                          return (
                            <div key={`${rcp.name}-${idx}-${testerRerollKey}`} className="flex flex-col items-end">
                              <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 font-mono mb-1">
                                <span className="w-4 h-4 rounded-full bg-emerald-600/40 text-emerald-300 font-bold flex items-center justify-center text-[9px]">
                                  {rcp.initial}
                                </span>
                                <span className="text-zinc-200 font-semibold">{rcp.name}</span>
                                <span>•</span>
                                <span>{rcp.phone}</span>
                                {previewImage && (
                                  <span className="px-1.5 py-0.2 rounded bg-purple-500/25 text-purple-300 text-[9px] font-semibold flex items-center gap-1 border border-purple-500/30">
                                    <Dice5 className="w-2.5 h-2.5" />
                                    Pool Img #{((idx + testerRerollKey) % mediaPreviewUrls.length) + 1}
                                  </span>
                                )}
                                <span className="px-1 rounded bg-emerald-500/20 text-emerald-400 text-[9px]">
                                  Var #{idx + 1}
                                </span>
                              </div>

                              <div className="max-w-[90%] rounded-2xl rounded-tr-xs bg-[#005c4b] text-white p-2.5 text-xs leading-relaxed shadow-sm">
                                {previewImage && (
                                  <div className="mb-2 overflow-hidden rounded-xl bg-black/40 border border-white/10">
                                    <img
                                      src={previewImage}
                                      alt="Broadcast Pool Preview"
                                      className="w-full max-h-48 object-cover rounded-xl"
                                    />
                                    <div className="px-2 py-0.5 bg-black/60 text-[9px] text-zinc-300 flex items-center justify-between font-mono">
                                      <span>Random Media Pool</span>
                                      <span className="text-emerald-400">1 of {mediaPreviewUrls.length} in Pool</span>
                                    </div>
                                  </div>
                                )}
                                <p className="whitespace-pre-wrap">{parsedText}</p>
                                <div className="flex items-center justify-end gap-1 text-[9px] text-zinc-300/80 font-mono mt-1">
                                  <span>10:45 AM</span>
                                  <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>

                      <div className="px-3.5 py-2 bg-[#111b21] border-t border-white/10 text-[10px] text-zinc-400 flex flex-wrap items-center gap-2 font-mono">
                        <div className="flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span>
                            <strong>Anti-Ban Engine:</strong> Spintax randomizes phrasing for each recipient.
                          </span>
                        </div>
                        {mediaPreviewUrls.length > 0 && (
                          <div className="flex items-center gap-1.5 text-purple-300">
                            <Dice5 className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                            <span>
                              <strong>Media Hash Randomizer:</strong> Exactly 1 image randomly chosen per contact from your pool of {mediaPreviewUrls.length}.
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Random Anti-Ban Delay Controls */}
                <div className="p-3 rounded-xl bg-card border border-border/60 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <span className="text-xs font-semibold text-foreground block">
                        Random Anti-Ban Delay (Seconds)
                      </span>
                      <span className="text-[10px] text-muted-foreground block">
                        Random pause between each message ({minDelaySec}s – {Math.max(minDelaySec, maxDelaySec)}s). Min 2s, Max 120s.
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[
                        { label: "8–18s", min: 8, max: 18 },
                        { label: "15–30s", min: 15, max: 30 },
                        { label: "25–45s", min: 25, max: 45 },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => {
                            setMinDelaySec(preset.min)
                            setMaxDelaySec(preset.max)
                          }}
                          className={`px-2 py-0.5 text-[10px] font-mono rounded-md border cursor-pointer transition-colors ${
                            minDelaySec === preset.min && maxDelaySec === preset.max
                              ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40 font-bold"
                              : "bg-muted/40 text-muted-foreground border-border/40 hover:bg-muted"
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-mono text-muted-foreground uppercase">Min Delay (sec)</label>
                      <input
                        type="number"
                        min={2}
                        max={120}
                        value={minDelaySec}
                        onChange={(e) => {
                          const val = Math.max(2, Math.min(120, Number(e.target.value) || 2))
                          setMinDelaySec(val)
                          if (maxDelaySec < val) setMaxDelaySec(val)
                        }}
                        className="w-full h-8 px-2.5 text-xs font-mono rounded-lg border border-border/60 bg-background focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-mono text-muted-foreground uppercase">Max Delay (sec)</label>
                      <input
                        type="number"
                        min={minDelaySec}
                        max={120}
                        value={maxDelaySec}
                        onChange={(e) => {
                          const val = Math.max(minDelaySec, Math.min(120, Number(e.target.value) || minDelaySec))
                          setMaxDelaySec(val)
                        }}
                        className="w-full h-8 px-2.5 text-xs font-mono rounded-lg border border-border/60 bg-background focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                  {minDelaySec < 5 ? (
                    <div className="text-[11px] text-amber-400 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5 flex items-center gap-1.5">
                      <span>⚠️ Delays under 5s increase WhatsApp ban risk. Recommended: 8–18s or higher.</span>
                    </div>
                  ) : (
                    <div className="text-[10px] text-muted-foreground pt-0.5">
                      💡 Anti-Ban Tip: Combine Spintax <code className="font-mono text-emerald-400">{"{Hi|Hello}"}</code>, Batch Cooldown, and 2+ online sessions for safest delivery.
                    </div>
                  )}
                </div>

                {/* Batch Cooldown & Schedule Controls */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Scheduled Broadcast */}
                  <div className="p-3 rounded-xl bg-card border border-border/60 space-y-1.5">
                    <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-sky-400" />
                      <span>Schedule Campaign (Optional)</span>
                    </label>
                    <input
                      type="datetime-local"
                      value={scheduledAt}
                      onChange={(e) => setScheduledAt(e.target.value)}
                      className="w-full h-8 px-2.5 text-xs font-mono rounded-lg border border-border/60 bg-background focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      Leave empty to send immediately.
                    </p>
                  </div>

                  {/* Batch Cooldown (Smart Pause) */}
                  <div className="p-3 rounded-xl bg-card border border-border/60 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">Batch Cooldown (Smart Pause)</span>
                      <input
                        type="checkbox"
                        checked={batchCooldownEnabled}
                        onChange={(e) => setBatchCooldownEnabled(e.target.checked)}
                        className="w-4 h-4 accent-emerald-500 cursor-pointer"
                      />
                    </div>
                    {batchCooldownEnabled ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-mono text-muted-foreground">Every N msgs</label>
                          <input
                            type="number"
                            min={5}
                            max={500}
                            value={batchSize}
                            onChange={(e) => setBatchSize(Math.max(5, Math.min(500, Number(e.target.value) || 20)))}
                            className="w-full h-7 px-2 text-xs font-mono rounded border border-border/60 bg-background"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] font-mono text-muted-foreground">Pause (sec)</label>
                          <input
                            type="number"
                            min={10}
                            max={1800}
                            value={batchCooldownSec}
                            onChange={(e) => setBatchCooldownSec(Math.max(10, Math.min(1800, Number(e.target.value) || 120)))}
                            className="w-full h-7 px-2 text-xs font-mono rounded border border-border/60 bg-background"
                          />
                        </div>
                      </div>
                    ) : (
                      <p className="text-[10px] text-muted-foreground">
                        Auto-pause (e.g. 120s after every 20 msgs) for extra anti-ban safety.
                      </p>
                    )}
                  </div>
                </div>

                {/* Pre-check (Mandatory) */}
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/30">
                  <div className="space-y-0.5">
                    <span className="text-xs font-semibold text-foreground flex items-center gap-2">
                      Verify WhatsApp Registration
                      <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 font-bold">
                        Mandatory
                      </span>
                    </span>
                    <span className="text-[10px] text-muted-foreground block">
                      Always enabled: numbers are pre-verified on WhatsApp before sending to skip invalid digits and protect your session.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={true}
                    disabled
                    readOnly
                    title="Mandatory anti-ban protection"
                    className="w-4 h-4 accent-emerald-500 cursor-not-allowed opacity-90 shrink-0"
                  />
                </div>

                {/* Feedback Alert */}
                {statusFeedback && (
                  <div
                    className={`p-3.5 rounded-xl text-xs flex items-center gap-2 ${
                      statusFeedback.success
                        ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                        : "bg-destructive/10 text-destructive border border-destructive/20"
                    }`}
                  >
                    {statusFeedback.success ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{statusFeedback.message}</span>
                  </div>
                )}

                {/* Launch CTA Button */}
                <Button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 bg-emerald-600 hover:bg-emerald-500 text-white font-bold gap-2 text-sm rounded-xl shadow-lg shadow-emerald-600/20 cursor-pointer"
                >
                  <Megaphone className="w-4 h-4" />
                  <span>
                    {loading
                      ? "Initializing Broadcast Engine..."
                      : recipientMode === "contacts" && selectedContactJids.size > 0
                      ? `Launch Broadcast to ${selectedContactJids.size} Selected Contact(s)`
                      : "Launch Broadcast Campaign"}
                  </span>
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Right Column: Campaign History & Queue (6 cols on desktop) */}
        <div className={`xl:col-span-6 space-y-4 ${mobileTab === "history" ? "block" : "hidden xl:block"}`}>
          <Card className="border-border/60 shadow-md">
            <CardHeader className="p-4 sm:p-5 border-b border-border/40 pb-4">
              <CardTitle className="text-sm font-bold flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-sky-400" />
                  <span>Campaign History & Queue</span>
                </span>
                <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border/40">
                  {campaigns.length} Campaigns
                </span>
              </CardTitle>
            </CardHeader>

            <CardContent className="p-0">
              {campaigns.length === 0 ? (
                <div className="p-10 text-center text-xs text-muted-foreground space-y-2">
                  <Megaphone className="w-8 h-8 mx-auto opacity-30 text-emerald-500" />
                  <p className="font-semibold text-foreground">No broadcast campaigns yet</p>
                  <p className="text-[11px]">
                    Configure and launch your first bulk campaign from the composer on the left.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-muted/30 text-muted-foreground border-b border-border/40 text-[11px]">
                      <tr>
                        <th className="p-3 font-semibold">Campaign</th>
                        <th className="p-3 font-semibold">Progress</th>
                        <th className="p-3 font-semibold">Status</th>
                        <th className="p-3 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/20 font-sans">
                      {campaigns.map((c) => {
                        const total = c.total_recipients || 0
                        const success = c.success_count || 0
                        const fail = c.fail_count || 0
                        const processed = success + fail
                        const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0
                        const st = (c.status || "SCHEDULED").toUpperCase()
                        const isLoading = actionLoadingId === c.id

                        return (
                          <tr key={c.id} className="hover:bg-muted/30 transition-colors">
                            <td className="p-3 align-top">
                              <div className="font-bold text-foreground truncate max-w-[150px]" title={c.title}>
                                {c.title}
                              </div>
                              <div className="text-[10px] text-muted-foreground font-mono mt-0.5">
                                #{c.id} • {new Date(c.created_at).toLocaleDateString()}
                              </div>
                            </td>

                            <td className="p-3 align-top">
                              <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                                <span className="text-emerald-400 font-bold">{success} sent</span>
                                <span className="text-muted-foreground">/ {total}</span>
                              </div>
                              <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
                                <div
                                  className={`h-full transition-all duration-300 ${
                                    st === "PAUSED" ? "bg-amber-400" : "bg-emerald-500"
                                  }`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              {fail > 0 && (
                                <span className="text-[10px] text-destructive font-mono mt-0.5 block">
                                  ({fail} failed)
                                </span>
                              )}
                            </td>

                            <td className="p-3 align-top">
                              {st === "PROCESSING" ? (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-bold border border-emerald-500/30 flex items-center gap-1 w-fit">
                                  <RefreshCw className="w-3 h-3 animate-spin" />
                                  Running
                                </span>
                              ) : st === "PAUSED" ? (
                                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 text-[10px] font-bold border border-amber-500/30 flex items-center gap-1 w-fit">
                                  <Pause className="w-3 h-3" />
                                  Paused
                                </span>
                              ) : st === "COMPLETED" ? (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-[10px] font-bold border border-emerald-500/20 flex items-center gap-1 w-fit">
                                  <CheckCheck className="w-3 h-3 text-[#53bdeb]" />
                                  Done
                                </span>
                              ) : st === "CANCELLED" ? (
                                <span className="px-2 py-0.5 rounded-full bg-muted text-muted-foreground text-[10px] font-mono border border-border/40 w-fit block">
                                  Cancelled
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-400 text-[10px] font-mono w-fit block">
                                  {st}
                                </span>
                              )}
                            </td>

                            <td className="p-3 align-top text-right">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                {(st === "PROCESSING" || st === "SCHEDULED") && (
                                  <>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isLoading}
                                      onClick={() => handleCampaignAction(c.id, "pause")}
                                      className="h-7 text-[11px] px-2 text-amber-400 hover:bg-amber-500/10 border-amber-500/30 cursor-pointer"
                                    >
                                      <Pause className="w-3 h-3 mr-1" />
                                      Pause
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isLoading}
                                      onClick={() => handleCampaignAction(c.id, "cancel")}
                                      className="h-7 text-[11px] px-2 text-destructive hover:bg-destructive/10 border-destructive/30 cursor-pointer"
                                    >
                                      <StopCircle className="w-3 h-3 mr-1" />
                                      Stop
                                    </Button>
                                  </>
                                )}
                                {st === "PAUSED" && (
                                  <>
                                    <Button
                                      size="sm"
                                      disabled={isLoading}
                                      onClick={() => handleCampaignAction(c.id, "resume")}
                                      className="h-7 text-[11px] px-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                                    >
                                      <Play className="w-3 h-3 mr-1" />
                                      Resume
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={isLoading}
                                      onClick={() => handleCampaignAction(c.id, "cancel")}
                                      className="h-7 text-[11px] px-2 text-destructive hover:bg-destructive/10 border-destructive/30 cursor-pointer"
                                    >
                                      <StopCircle className="w-3 h-3 mr-1" />
                                      Stop
                                    </Button>
                                  </>
                                )}
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => handleDownloadReport(c.id)}
                                  title="Download Delivery Report (CSV)"
                                  className="h-7 text-[11px] px-2 text-sky-400 hover:bg-sky-500/10 border-sky-500/30 cursor-pointer"
                                >
                                  <Download className="w-3 h-3 mr-1" />
                                  CSV
                                </Button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
