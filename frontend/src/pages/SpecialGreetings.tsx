import { useState, useEffect, useMemo, useRef } from "react"
import {
  Gift,
  Calendar,
  Upload,
  Send,
  Plus,
  Trash2,
  CheckCircle2,
  Clock,
  Sparkles,
  Users,
  Search,
  CheckSquare,
  Square,
  AlertCircle,
  RefreshCw,
  Info,
  Pencil,
  Pause,
  Play,
  X,
  Check,
  Globe,
  UserCheck,
  Smartphone,
  ListOrdered,
  Bolt,
  ShieldCheck,
  Image as ImageIcon
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface Greeting {
  id: string | number
  title: string
  target_date?: string
  targetDate?: string
  status?: string
  media_url?: string
  mediaUrl?: string
  message_text?: string
  caption?: string
  session_id?: string
  sessionId?: string
  delay_minutes?: number
  delayMinutes?: number
  post_to_status?: number | boolean
  postToStatus?: number | boolean
  total_sent_today?: number
  status_posted_date?: string
  created_at?: string
}

export function SpecialGreetings() {
  const [greetings, setGreetings] = useState<Greeting[]>([])
  const [todayIST, setTodayIST] = useState<string>("")
  const [sessions, setSessions] = useState<any[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [istTime, setIstTime] = useState<string>("")

  // Create / Edit Modal State
  const [showModal, setShowModal] = useState(false)
  const [editingId, setEditingId] = useState<string | number | null>(null)
  const [formTitle, setFormTitle] = useState("")
  const [formDate, setFormDate] = useState(new Date().toISOString().split("T")[0])
  const [formDelay, setFormDelay] = useState<number>(0)
  const [formSession, setFormSession] = useState("all")
  const [formMessage, setFormMessage] = useState("")
  const [formAutoStatus, setFormAutoStatus] = useState(true)
  const [formIsActive, setFormIsActive] = useState(true)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewMediaUrl, setPreviewMediaUrl] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Status Post Audience Modal State
  const [showAudienceModal, setShowAudienceModal] = useState(false)
  const [activeGreeting, setActiveGreeting] = useState<Greeting | null>(null)
  const [postSessionId, setPostSessionId] = useState("")
  const [audienceMode, setAudienceMode] = useState<"all" | "selected" | "self" | "custom">("all")
  const [rememberPreference, setRememberPreference] = useState(true)
  const [contacts, setContacts] = useState<any[]>([])
  const [loadingContacts, setLoadingContacts] = useState(false)
  const [contactSearch, setContactSearch] = useState("")
  const [selectedContacts, setSelectedContacts] = useState<Set<string>>(new Set())
  const [customNumbers, setCustomNumbers] = useState("")
  const [postingStatus, setPostingStatus] = useState(false)

  // Live IST Clock (India Standard Time Asia/Kolkata)
  useEffect(() => {
    const updateClock = () => {
      const now = new Date()
      const options: Intl.DateTimeFormatOptions = {
        timeZone: "Asia/Kolkata",
        hour12: true,
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        day: "2-digit",
        month: "short",
        year: "numeric"
      }
      setIstTime(new Intl.DateTimeFormat("en-IN", options).format(now))
    }
    updateClock()
    const timer = setInterval(updateClock, 1000)
    return () => clearInterval(timer)
  }, [])

  // Restore saved audience mode preference
  useEffect(() => {
    try {
      const savedMode = localStorage.getItem("wa_status_saved_audience_mode")
      if (savedMode && ["all", "selected", "self", "custom"].includes(savedMode)) {
        setAudienceMode(savedMode as any)
      }
      const savedAud = localStorage.getItem("wa_status_saved_audience")
      if (savedAud) {
        const arr = JSON.parse(savedAud)
        if (Array.isArray(arr) && arr.length > 0) {
          setSelectedContacts(new Set(arr))
        }
      }
    } catch (e) {}
  }, [])

  useEffect(() => {
    fetchGreetings()
    fetchSessions()
  }, [])

  // Load Greetings & current IST Date
  const fetchGreetings = async () => {
    setLoading(true)
    try {
      const res = await api.get("/v1/special-greetings")
      const d = res.data?.data || res.data || {}
      const list = d.greetings || (Array.isArray(d) ? d : [])
      setGreetings(list)
      if (d.todayIST) {
        setTodayIST(d.todayIST)
      } else {
        const now = new Date()
        setTodayIST(now.toISOString().split("T")[0])
      }
    } catch (err: any) {
      try {
        const fallback = await api.get("/special-greetings")
        const d = fallback.data?.data || fallback.data || {}
        setGreetings(d.greetings || (Array.isArray(d) ? d : []))
        if (d.todayIST) setTodayIST(d.todayIST)
      } catch (e: any) {
        toast.error("Failed to load greetings: " + (e.message || "Network error"))
      }
    } finally {
      setLoading(false)
    }
  }

  // Load WhatsApp Sessions
  const fetchSessions = async () => {
    try {
      const res = await api.get("/sessions")
      const list = res.data?.sessions || res.data?.data || (Array.isArray(res.data) ? res.data : [])
      setSessions(list)
      const connected = list.find((s: any) => {
        const st = String(s.status || "").toUpperCase()
        return st === "CONNECTED" || st === "ONLINE" || st === "OPEN" || st === "READY"
      })
      if (connected) {
        setPostSessionId(connected.sessionId || connected.session_id || connected.id)
      } else if (list.length > 0) {
        setPostSessionId(list[0].sessionId || list[0].session_id || list[0].id)
      }
    } catch (e) {}
  }

  // Load Contacts for Audience Picker
  const loadContacts = async () => {
    setLoadingContacts(true)
    try {
      const sess = postSessionId || "all"
      const res = await api.get(`/contacts?limit=5000&sessionId=${encodeURIComponent(sess)}`)
      const raw = res.data?.data || res.data?.contacts || (Array.isArray(res.data) ? res.data : [])
      
      const map = new Map<string, any>()
      raw.forEach((c: any) => {
        if (c.jid && c.jid.includes("@lid")) return
        const phone = (c.phone_number || c.phone || c.jid?.split("@")[0] || "").replace(/[^0-9]/g, "")
        if (phone.length >= 10 && !map.has(phone)) {
          map.set(phone, {
            phone,
            name: c.name || c.verified_name || c.notify_name || `+${phone}`,
            isBusiness: Boolean(c.is_business)
          })
        }
      })
      const list = Array.from(map.values())
      setContacts(list)

      // If nothing selected yet, select all by default
      if (selectedContacts.size === 0 && list.length > 0) {
        setSelectedContacts(new Set(list.map((c) => c.phone)))
      }
    } catch (err) {
      toast.error("Failed to load contacts directory")
    } finally {
      setLoadingContacts(false)
    }
  }

  // Open Create Modal
  const openCreateModal = () => {
    setEditingId(null)
    setFormTitle("")
    setFormDate(todayIST || new Date().toISOString().split("T")[0])
    setFormDelay(0)
    setFormSession("all")
    setFormMessage("")
    setFormAutoStatus(true)
    setFormIsActive(true)
    setSelectedFile(null)
    setPreviewMediaUrl(null)
    if (fileInputRef.current) fileInputRef.current.value = ""
    setShowModal(true)
  }

  // Open Edit Modal
  const openEditModal = (g: Greeting) => {
    setEditingId(g.id)
    setFormTitle(g.title || "")
    setFormDate(g.target_date || g.targetDate || todayIST || new Date().toISOString().split("T")[0])
    setFormDelay(Number(g.delay_minutes ?? g.delayMinutes ?? 0))
    setFormSession(g.session_id || g.sessionId || "all")
    setFormMessage(g.message_text || g.caption || "")
    setFormAutoStatus(g.post_to_status !== 0 && g.post_to_status !== false)
    setFormIsActive((g.status || "ACTIVE").toUpperCase() === "ACTIVE")
    setSelectedFile(null)
    setPreviewMediaUrl(g.media_url || g.mediaUrl || null)
    if (fileInputRef.current) fileInputRef.current.value = ""
    setShowModal(true)
  }

  // Handle File Input Change
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      setSelectedFile(file)
      const reader = new FileReader()
      reader.onload = () => {
        setPreviewMediaUrl(reader.result as string)
      }
      reader.readAsDataURL(file)
    }
  }

  const clearSelectedImage = () => {
    setSelectedFile(null)
    setPreviewMediaUrl(null)
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  // Save (Create or Update) Greeting
  const handleSaveGreeting = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formTitle.trim()) {
      toast.error("Please enter a title for this festival or special occasion.")
      return
    }

    if (!formMessage.trim() && !selectedFile && !previewMediaUrl) {
      toast.error("Please enter a greeting message text or upload a poster photo banner.")
      return
    }

    setSaving(true)
    try {
      const formData = new FormData()
      if (editingId) formData.append("id", String(editingId))
      formData.append("title", formTitle.trim())
      formData.append("targetDate", formDate)
      formData.append("delayMinutes", String(formDelay))
      formData.append("sessionId", formSession)
      formData.append("messageText", formMessage.trim())
      formData.append("postToStatus", formAutoStatus ? "1" : "0")
      formData.append("status", formIsActive ? "ACTIVE" : "INACTIVE")

      if (selectedFile) {
        formData.append("media", selectedFile)
      } else if (previewMediaUrl && editingId) {
        formData.append("mediaUrl", previewMediaUrl)
      }

      const token = localStorage.getItem("jwt_token") || localStorage.getItem("token")
      const res = await fetch("/api/v1/special-greetings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`
        },
        body: formData
      })
      const data = await res.json()
      if (!data.status && data.status !== 200 && data.status !== 201) {
        throw new Error(data.message || data.error || "Failed to save greeting")
      }

      toast.success(editingId ? "Event greeting updated successfully!" : "Special day greeting scheduled successfully!")
      setShowModal(false)
      fetchGreetings()
    } catch (err: any) {
      toast.error(err.message || "Failed to save greeting")
    } finally {
      setSaving(false)
    }
  }

  // Toggle Greeting Status (Active / Paused)
  const handleToggle = async (id: string | number, currentStatus?: string) => {
    const newStatus = (currentStatus || "ACTIVE").toUpperCase() === "ACTIVE" ? "INACTIVE" : "ACTIVE"
    try {
      await api.patch(`/v1/special-greetings/${id}/toggle`, { status: newStatus })
      toast.info(`Greeting status set to ${newStatus === "ACTIVE" ? "Active" : "Paused"}.`)
      fetchGreetings()
    } catch (err: any) {
      try {
        await api.patch(`/special-greetings/${id}/toggle`, { status: newStatus })
        toast.info(`Greeting status set to ${newStatus === "ACTIVE" ? "Active" : "Paused"}.`)
        fetchGreetings()
      } catch (e: any) {
        toast.error(e.message || "Failed to toggle status")
      }
    }
  }

  // Delete Greeting
  const handleDelete = async (id: string | number) => {
    const confirmed = await modalConfirm({
      title: "Delete Event Greeting",
      message: "Are you sure you want to permanently remove this festival greeting event?",
      type: "danger",
      confirmText: "Delete Greeting"
    })
    if (!confirmed) return

    try {
      await api.delete(`/v1/special-greetings/${id}`)
      toast.success("Greeting removed.")
      fetchGreetings()
    } catch (err: any) {
      try {
        await api.delete(`/special-greetings/${id}`)
        toast.success("Greeting removed.")
        fetchGreetings()
      } catch (e: any) {
        toast.error(e.message || "Failed to delete")
      }
    }
  }

  // Open WhatsApp Status Audience Modal
  const openStatusAudienceModal = (greeting: Greeting) => {
    setActiveGreeting(greeting)
    if (greeting.session_id && greeting.session_id !== "all") {
      setPostSessionId(greeting.session_id)
    }
    setShowAudienceModal(true)
    if (audienceMode === "selected" && contacts.length === 0) {
      loadContacts()
    }
  }

  // Filter Contacts in Selected Mode
  const filteredContacts = useMemo(() => {
    if (!contactSearch.trim()) return contacts
    const q = contactSearch.toLowerCase()
    return contacts.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q))
  }, [contacts, contactSearch])

  // Contact Selection Handlers
  const toggleContact = (phone: string) => {
    setSelectedContacts((prev) => {
      const next = new Set(prev)
      if (next.has(phone)) next.delete(phone)
      else next.add(phone)
      return next
    })
  }

  const batchSelectContacts = (count: number) => {
    setSelectedContacts((prev) => {
      const next = new Set(prev)
      let added = 0
      for (const c of filteredContacts) {
        if (!next.has(c.phone)) {
          next.add(c.phone)
          added++
          if (added >= count) break
        }
      }
      return next
    })
  }

  const selectAllFiltered = () => {
    setSelectedContacts((prev) => {
      const next = new Set(prev)
      filteredContacts.forEach((c) => next.add(c.phone))
      return next
    })
  }

  const clearSelectedContacts = () => {
    setSelectedContacts(new Set())
  }

  // Parse Custom Numbers
  const parsedCustomNumbers = useMemo(() => {
    return customNumbers
      .split(/[\n,]+/)
      .map((x) => x.replace(/[^0-9]/g, ""))
      .filter((x) => x.length >= 10 && x.length <= 15)
  }, [customNumbers])

  // Submit WhatsApp Status Post
  const submitPostStatus = async () => {
    if (!activeGreeting) return
    if (!postSessionId) {
      toast.warning("Please select an active WhatsApp sender session.")
      return
    }

    let targetContacts: string[] = []
    if (audienceMode === "all") {
      targetContacts = [] // Native broadcast to all phonebook contacts
    } else if (audienceMode === "selected") {
      targetContacts = Array.from(selectedContacts)
      if (targetContacts.length === 0) {
        toast.warning("Please select at least 1 contact or switch to 'All Contacts'.")
        return
      }
    } else if (audienceMode === "custom") {
      targetContacts = parsedCustomNumbers
      if (targetContacts.length === 0) {
        toast.warning("Please enter valid phone numbers (10-15 digits without '+').")
        return
      }
    } else if (audienceMode === "self") {
      targetContacts = ["self"]
    }

    // Save preferences
    if (rememberPreference) {
      try {
        localStorage.setItem("wa_status_saved_audience_mode", audienceMode)
        if (audienceMode === "selected") {
          localStorage.setItem("wa_status_saved_audience", JSON.stringify(targetContacts))
        }
      } catch (e) {}
    }

    setPostingStatus(true)
    try {
      const isBig = targetContacts && targetContacts.length > 500
      toast.info(
        isBig
          ? `Broadcasting status to ${targetContacts.length} contacts. Generating encryption keys may take ~1-2 minutes...`
          : "Uploading poster banner & publishing WhatsApp Status Story..."
      )
      const res = await api.post(`/v1/special-greetings/${activeGreeting.id}/post-status`, {
        sessionId: postSessionId,
        targetContacts
      })
      toast.success(res.data?.message || "Status successfully published to your WhatsApp Story!")
      setShowAudienceModal(false)
      fetchGreetings()
    } catch (err: any) {
      toast.error(err.message || "Failed to post status to WhatsApp")
    } finally {
      setPostingStatus(false)
    }
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Banner Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-400 border border-amber-500/20 shadow-sm">
            <Gift className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
              Special Day & Festival Greetings
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Automatic 1st-message-of-the-day photo banner & greetings (Strict Asia/Kolkata IST Time).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Live IST Clock Box */}
          <div className="px-3.5 py-1.5 rounded-xl border border-emerald-500/30 bg-card shadow-sm flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-emerald-400 animate-pulse shrink-0" />
            <div>
              <span className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider block">
                India Standard Time
              </span>
              <span className="text-xs font-mono font-bold text-emerald-400 block">
                {istTime || "--"}
              </span>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={fetchGreetings}
            disabled={loading}
            className="h-9 text-xs gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-primary" : ""}`} />
            <span>Refresh</span>
          </Button>

          <Button
            size="sm"
            onClick={openCreateModal}
            className="h-9 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>New Event Greeting</span>
          </Button>
        </div>
      </div>

      {/* Explanation / Info Alert Banner */}
      <div className="p-4 rounded-xl border border-sky-500/25 bg-sky-500/5 flex items-start gap-3 text-xs text-muted-foreground">
        <Info className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
        <div className="leading-relaxed">
          <strong className="text-foreground">How it works: </strong>
          When a customer messages your WhatsApp on the target date, they receive your{" "}
          <strong className="text-foreground">Photo Banner + Festive Greeting</strong> on their 1st message of that day.
          Afterwards, Gemini AI converses with them normally. Each contact receives the festive greeting only once per day.
        </div>
      </div>

      {/* Greetings Grid Container */}
      {loading && greetings.length === 0 ? (
        <div className="text-center py-16 text-muted-foreground">
          <RefreshCw className="w-8 h-8 animate-spin mx-auto text-emerald-500 mb-3" />
          <p className="text-xs">Loading event greetings...</p>
        </div>
      ) : greetings.length === 0 ? (
        <Card className="border-dashed border-border/80 shadow-sm">
          <CardContent className="py-16 text-center space-y-3">
            <Gift className="w-12 h-12 text-muted-foreground/30 mx-auto" />
            <h3 className="font-bold text-base text-foreground font-heading">No Event Greetings Scheduled</h3>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              Click &quot;New Event Greeting&quot; to schedule festive banners for Diwali, Durga Puja, Eid, New Year, Independence Day, or custom customer milestones.
            </p>
            <Button
              size="sm"
              onClick={openCreateModal}
              className="h-9 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-bold gap-1.5 cursor-pointer mt-2"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Greeting</span>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {greetings.map((g) => {
            const dateStr = g.target_date || g.targetDate || ""
            const mediaUrl = g.media_url || g.mediaUrl
            const caption = g.message_text || g.caption || ""
            const isActive = (g.status || "ACTIVE").toUpperCase() === "ACTIVE"
            const isToday = dateStr === todayIST
            const isFuture = dateStr > todayIST
            const delayVal = Number(g.delay_minutes ?? g.delayMinutes ?? 0)
            const isStatusActive = g.post_to_status !== 0 && g.post_to_status !== false
            const isPostedToday = g.status_posted_date === todayIST

            return (
              <Card
                key={g.id}
                className="overflow-hidden flex flex-col group border-border/60 hover:border-emerald-500/40 shadow-sm hover:shadow-md transition-all"
              >
                {/* Banner Thumbnail */}
                <div className="h-44 bg-slate-950 relative overflow-hidden flex items-center justify-center border-b border-border/40">
                  {mediaUrl ? (
                    <img
                      src={mediaUrl}
                      alt={g.title}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="text-center text-muted-foreground p-4">
                      <Gift className="w-10 h-10 mx-auto text-amber-400 opacity-60 mb-1" />
                      <span className="text-[11px] font-mono text-muted-foreground">Poster Banner Only (No Photo)</span>
                    </div>
                  )}
                  {/* Status Indicator */}
                  <div className="absolute top-3 right-3 flex items-center gap-1.5">
                    {isToday ? (
                      <Badge className="bg-emerald-500/90 text-white border-none shadow-sm gap-1 text-[10px] font-bold">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                        Active Today
                      </Badge>
                    ) : isFuture ? (
                      <Badge variant="outline" className="bg-sky-500/10 text-sky-400 border-sky-500/30 text-[10px] gap-1">
                        <Clock className="w-3 h-3" />
                        Upcoming
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="bg-muted text-muted-foreground border-border text-[10px]">
                        Passed
                      </Badge>
                    )}
                  </div>
                </div>

                <CardContent className="p-4 sm:p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[11px] font-mono border-primary/30 text-primary gap-1">
                          <Calendar className="w-3 h-3" />
                          {dateStr}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-mono gap-1 ${
                            delayVal > 0 ? "border-amber-500/30 text-amber-400 bg-amber-500/5" : "border-emerald-500/30 text-emerald-400 bg-emerald-500/5"
                          }`}
                        >
                          {delayVal > 0 ? <Clock className="w-3 h-3" /> : <Bolt className="w-3 h-3" />}
                          {delayVal > 0 ? `+${delayVal}m Delay` : "Instant"}
                        </Badge>
                      </div>
                    </div>

                    <h3 className="font-bold text-base text-foreground font-heading leading-snug">
                      {g.title}
                    </h3>

                    <p className="text-xs text-muted-foreground line-clamp-3 leading-relaxed font-sans whitespace-pre-wrap">
                      {caption || <span className="italic opacity-60">(Photo banner only - no caption)</span>}
                    </p>
                  </div>

                  {/* Card Footer */}
                  <div className="pt-3 border-t border-border/40 space-y-3">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="flex items-center gap-1 font-mono">
                        <Send className="w-3 h-3 text-emerald-400" />
                        <strong className="text-foreground">{g.total_sent_today || 0}</strong> sent today
                      </span>
                      <Badge
                        variant="outline"
                        className={`text-[9px] font-mono px-1.5 py-0.5 ${
                          isPostedToday
                            ? "border-sky-500/30 text-sky-400 bg-sky-500/10"
                            : isStatusActive
                            ? "border-emerald-500/30 text-emerald-400 bg-emerald-500/10"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {isPostedToday ? "Status: Posted Today" : isStatusActive ? "Auto-Status: ON" : "Auto-Status: OFF"}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-1">
                      {mediaUrl ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openStatusAudienceModal(g)}
                          className={`h-8 text-xs font-semibold flex-1 gap-1.5 cursor-pointer ${
                            isPostedToday
                              ? "border-sky-500/40 text-sky-400 hover:bg-sky-500/10"
                              : "border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10"
                          }`}
                          title={isPostedToday ? "Already published today. Click to repost." : "Publish to WhatsApp Status"}
                        >
                          <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{isPostedToday ? "Repost Status" : "Post Status"}</span>
                        </Button>
                      ) : (
                        <div className="flex-1" />
                      )}

                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleToggle(g.id, g.status)}
                          className={`h-8 w-8 p-0 cursor-pointer ${isActive ? "text-amber-400 hover:bg-amber-500/10" : "text-emerald-400 hover:bg-emerald-500/10"}`}
                          title={isActive ? "Pause Greeting" : "Activate Greeting"}
                        >
                          {isActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEditModal(g)}
                          className="h-8 w-8 p-0 text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                          title="Edit Greeting"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDelete(g.id)}
                          className="h-8 w-8 p-0 text-destructive hover:bg-destructive/10 cursor-pointer"
                          title="Delete Greeting"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* CREATE / EDIT MODAL */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-in fade-in-50">
          <div className="bg-card border border-border/80 w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Modal Header (Fixed at top) */}
            <div className="p-4 border-b border-border/50 flex items-center justify-between shrink-0 bg-card">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Gift className="w-4 h-4 text-amber-400" />
                <span>{editingId ? "Edit Event Greeting" : "New Event Greeting"}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body Form */}
            <form onSubmit={handleSaveGreeting} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="p-4 sm:p-5 space-y-4 text-xs flex-1 overflow-y-auto">
                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">
                    Occasion / Festival Title <span className="text-destructive">*</span>
                  </label>
                  <Input
                    required
                    placeholder="e.g. Happy New Year / Durga Puja / Independence Day"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground">
                      Target Date (IST) <span className="text-destructive">*</span>
                    </label>
                    <Input
                      type="date"
                      required
                      value={formDate}
                      onChange={(e) => setFormDate(e.target.value)}
                      className="h-9 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground">Delivery Delay</label>
                    <select
                      className="w-full h-9 rounded-xl border border-border/60 bg-background px-3 text-xs shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      value={formDelay}
                      onChange={(e) => setFormDelay(Number(e.target.value))}
                    >
                      <option value={0}>Instant (Immediate)</option>
                      <option value={2}>2 Minutes Later</option>
                      <option value={5}>5 Minutes Later</option>
                      <option value={10}>10 Minutes Later</option>
                      <option value={15}>15 Minutes Later</option>
                      <option value={30}>30 Minutes Later</option>
                      <option value={60}>1 Hour Later</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">WhatsApp Sender Session</label>
                  <select
                    className="w-full h-9 rounded-xl border border-border/60 bg-background px-3 text-xs shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                    value={formSession}
                    onChange={(e) => setFormSession(e.target.value)}
                  >
                    <option value="all">All WhatsApp Numbers (Default)</option>
                    {sessions.map((s: any) => {
                      const sid = s.sessionId || s.session_id || s.id
                      return (
                        <option key={sid} value={sid}>
                          {s.name || sid} {s.phone_number ? `(+${s.phone_number})` : ""}
                        </option>
                      )
                    })}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground flex items-center justify-between">
                    <span>Greeting Message / Caption</span>
                    <span className="text-muted-foreground font-normal text-[11px]">(Optional if banner attached)</span>
                  </label>
                  <textarea
                    rows={3}
                    className="w-full rounded-xl border border-border/60 bg-background p-2.5 text-xs shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    placeholder="Write a festive greeting wish or leave blank to post photo banner only..."
                    value={formMessage}
                    onChange={(e) => setFormMessage(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">Festival Banner / Poster Photo</label>
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/*"
                    onChange={handleFileChange}
                    className="w-full text-xs file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-muted file:text-foreground hover:file:bg-muted/80"
                  />

                  {previewMediaUrl && (
                    <div className="relative mt-2 p-1.5 border border-border/60 rounded-xl overflow-hidden max-w-xs mx-auto bg-muted/20 text-center">
                      <img
                        src={previewMediaUrl}
                        alt="Banner Preview"
                        className="max-h-36 rounded-lg mx-auto object-cover"
                      />
                      <button
                        type="button"
                        onClick={clearSelectedImage}
                        className="absolute top-2 right-2 p-1 rounded-full bg-destructive text-white hover:bg-destructive/90 cursor-pointer"
                        title="Remove image"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Auto Status 9:00 AM Switch */}
                <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 space-y-1">
                  <label className="flex items-center gap-2 cursor-pointer font-bold text-emerald-400 text-xs">
                    <input
                      type="checkbox"
                      checked={formAutoStatus}
                      onChange={(e) => setFormAutoStatus(e.target.checked)}
                      className="w-4 h-4 rounded text-emerald-500 focus:ring-emerald-500 accent-emerald-500"
                    />
                    <span>Auto-Post to WhatsApp Status/Story (9:00 AM IST)</span>
                  </label>
                  <p className="text-[10px] text-muted-foreground leading-relaxed pl-6">
                    When active, your banner photo is automatically published to your WhatsApp Story on the target date morning for all contacts to view.
                  </p>
                </div>

                {/* Active Switch */}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="checkbox"
                    id="greetingActiveSwitch"
                    checked={formIsActive}
                    onChange={(e) => setFormIsActive(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-500 focus:ring-emerald-500 accent-emerald-500"
                  />
                  <label htmlFor="greetingActiveSwitch" className="font-semibold text-foreground text-xs cursor-pointer">
                    Active & Scheduled
                  </label>
                </div>
              </div>

              {/* Modal Actions (Fixed at bottom) */}
              <div className="p-3 sm:px-5 border-t border-border/40 flex items-center justify-end gap-2 bg-card shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowModal(false)}
                  className="h-9 text-xs cursor-pointer"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={saving}
                  className="h-9 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-bold gap-1.5 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{saving ? "Saving..." : editingId ? "Update Greeting" : "Save Greeting"}</span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* WHATSAPP STATUS AUDIENCE MODAL */}
      {showAudienceModal && activeGreeting && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="bg-card border border-border/80 w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-4 border-b border-border/50 flex items-center justify-between bg-muted/20">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-foreground font-heading">
                    Post to WhatsApp Status
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Choose your audience &amp; broadcast your festive status story.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAudienceModal(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs flex-1">
              {/* Mini Greeting Preview Card */}
              <div className="p-3 rounded-xl border border-border/60 bg-muted/30 flex items-center gap-3">
                <div className="w-12 h-12 rounded-lg bg-slate-950 border border-border/50 overflow-hidden shrink-0 flex items-center justify-center">
                  {activeGreeting.media_url || activeGreeting.mediaUrl ? (
                    <img
                      src={activeGreeting.media_url || activeGreeting.mediaUrl}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Gift className="w-6 h-6 text-amber-400 opacity-60" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-xs text-foreground truncate font-heading">
                      {activeGreeting.title}
                    </h4>
                    <Badge variant="outline" className="text-[9px] border-emerald-500/30 text-emerald-400 bg-emerald-500/10 font-mono">
                      Optimized
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                    {activeGreeting.message_text || activeGreeting.caption || "(Photo banner only - no caption)"}
                  </p>
                  <div className="flex items-center gap-2 mt-1 text-[10px] text-muted-foreground font-mono">
                    <span className="text-primary font-bold">{activeGreeting.target_date || activeGreeting.targetDate}</span>
                    <span>•</span>
                    <span>Status Broadcast</span>
                  </div>
                </div>
              </div>

              {/* Sender Session Selector */}
              <div className="space-y-1">
                <label className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  <span>WhatsApp Sender Session:</span>
                </label>
                <select
                  className="w-full h-9 rounded-xl border border-border/60 bg-background px-3 text-xs shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                  value={postSessionId}
                  onChange={(e) => setPostSessionId(e.target.value)}
                >
                  {sessions.map((s: any) => {
                    const sid = s.sessionId || s.session_id || s.id
                    return (
                      <option key={sid} value={sid}>
                        {s.name || sid} {s.phone_number ? `(+${s.phone_number})` : ""}
                      </option>
                    )
                  })}
                </select>
              </div>

              {/* Audience Cards: 4 Choices */}
              <div className="space-y-1.5">
                <label className="font-semibold text-foreground flex items-center gap-1.5 text-xs">
                  <Users className="w-3.5 h-3.5 text-primary" />
                  <span>Who can view this WhatsApp Status?</span>
                </label>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {/* Card 1: All Contacts */}
                  <div
                    onClick={() => setAudienceMode("all")}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
                      audienceMode === "all"
                        ? "border-emerald-500 bg-emerald-500/10 shadow-[0_0_0_1px_rgba(16,185,129,0.4)]"
                        : "border-border/60 bg-muted/10 hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-foreground truncate">
                        <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>All Contacts</span>
                      </div>
                      <input
                        type="radio"
                        checked={audienceMode === "all"}
                        readOnly
                        className="w-3.5 h-3.5 text-emerald-500 accent-emerald-500"
                      />
                    </div>
                    <span className="text-[10px] text-muted-foreground block">Full phonebook</span>
                  </div>

                  {/* Card 2: Selected Contacts */}
                  <div
                    onClick={() => {
                      setAudienceMode("selected")
                      if (contacts.length === 0) loadContacts()
                    }}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
                      audienceMode === "selected"
                        ? "border-emerald-500 bg-emerald-500/10 shadow-[0_0_0_1px_rgba(16,185,129,0.4)]"
                        : "border-border/60 bg-muted/10 hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-foreground truncate">
                        <UserCheck className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span>Selected</span>
                      </div>
                      <input
                        type="radio"
                        checked={audienceMode === "selected"}
                        readOnly
                        className="w-3.5 h-3.5 text-emerald-500 accent-emerald-500"
                      />
                    </div>
                    <span className="text-[10px] text-muted-foreground block">Pick from list</span>
                  </div>

                  {/* Card 3: Self Phone Only */}
                  <div
                    onClick={() => setAudienceMode("self")}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
                      audienceMode === "self"
                        ? "border-emerald-500 bg-emerald-500/10 shadow-[0_0_0_1px_rgba(16,185,129,0.4)]"
                        : "border-border/60 bg-muted/10 hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-foreground truncate">
                        <Smartphone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                        <span>My Phone</span>
                      </div>
                      <input
                        type="radio"
                        checked={audienceMode === "self"}
                        readOnly
                        className="w-3.5 h-3.5 text-emerald-500 accent-emerald-500"
                      />
                    </div>
                    <span className="text-[10px] text-muted-foreground block">Self test preview</span>
                  </div>

                  {/* Card 4: Custom Numbers */}
                  <div
                    onClick={() => setAudienceMode("custom")}
                    className={`p-3 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
                      audienceMode === "custom"
                        ? "border-emerald-500 bg-emerald-500/10 shadow-[0_0_0_1px_rgba(16,185,129,0.4)]"
                        : "border-border/60 bg-muted/10 hover:bg-muted/30"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <div className="flex items-center gap-1.5 font-bold text-xs text-foreground truncate">
                        <ListOrdered className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>Custom</span>
                      </div>
                      <input
                        type="radio"
                        checked={audienceMode === "custom"}
                        readOnly
                        className="w-3.5 h-3.5 text-emerald-500 accent-emerald-500"
                      />
                    </div>
                    <span className="text-[10px] text-muted-foreground block">Type numbers</span>
                  </div>
                </div>
              </div>

              {/* Sub-panel 1: All Contacts */}
              {audienceMode === "all" && (
                <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 flex items-center gap-3">
                  <Globe className="w-8 h-8 text-emerald-400 shrink-0" />
                  <div className="space-y-0.5">
                    <strong className="font-bold text-foreground block text-xs">
                      All Phonebook Contacts (Native WhatsApp Broadcast)
                    </strong>
                    <span className="text-[11px] text-muted-foreground block leading-relaxed">
                      Status will broadcast natively to <strong>everyone saved in your WhatsApp phonebook</strong> (including 2000+ contacts) who have your number saved. Fast 1-click publishing without any recipient limits!
                    </span>
                  </div>
                </div>
              )}

              {/* Sub-panel 2: Selected Contacts with Fast Batch Toolbar */}
              {audienceMode === "selected" && (
                <div className="space-y-2.5 p-3 rounded-xl border border-border/60 bg-muted/20">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                      <Input
                        placeholder="Search contacts by name or phone..."
                        value={contactSearch}
                        onChange={(e) => setContactSearch(e.target.value)}
                        className="h-8 pl-8 text-xs"
                      />
                    </div>

                    <div className="flex items-center gap-1 flex-wrap">
                      <div className="flex items-center gap-0.5 bg-muted/60 p-0.5 rounded-lg border border-border/50">
                        <button
                          type="button"
                          onClick={() => batchSelectContacts(25)}
                          className="px-1.5 py-0.5 rounded text-[10px] hover:bg-card text-muted-foreground hover:text-foreground font-mono"
                          title="Add 25 contacts"
                        >
                          +25
                        </button>
                        <button
                          type="button"
                          onClick={() => batchSelectContacts(50)}
                          className="px-1.5 py-0.5 rounded text-[10px] hover:bg-card text-muted-foreground hover:text-foreground font-mono"
                          title="Add 50 contacts"
                        >
                          +50
                        </button>
                        <button
                          type="button"
                          onClick={() => batchSelectContacts(100)}
                          className="px-1.5 py-0.5 rounded text-[10px] hover:bg-card text-muted-foreground hover:text-foreground font-mono"
                          title="Add 100 contacts"
                        >
                          +100
                        </button>
                        <button
                          type="button"
                          onClick={() => batchSelectContacts(250)}
                          className="px-1.5 py-0.5 rounded text-[10px] hover:bg-card text-muted-foreground hover:text-foreground font-mono"
                          title="Add 250 contacts"
                        >
                          +250
                        </button>
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={selectAllFiltered}
                        className="h-7 text-[10px] px-2 text-emerald-400 border-emerald-500/30"
                      >
                        All
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={clearSelectedContacts}
                        className="h-7 text-[10px] px-2 text-destructive border-destructive/30"
                      >
                        Clear
                      </Button>
                    </div>
                  </div>

                  {/* Scrollable Contacts List */}
                  <div className="border border-border/60 rounded-xl p-2 bg-background/50 max-h-52 overflow-y-auto space-y-1">
                    {loadingContacts ? (
                      <div className="py-8 text-center text-muted-foreground">
                        <RefreshCw className="w-5 h-5 animate-spin mx-auto text-emerald-500 mb-1.5" />
                        <span>Loading contacts directory...</span>
                      </div>
                    ) : filteredContacts.length === 0 ? (
                      <div className="py-8 text-center text-muted-foreground">
                        <span>No contacts found.</span>
                      </div>
                    ) : (
                      filteredContacts.map((c) => {
                        const isChecked = selectedContacts.has(c.phone)
                        return (
                          <div
                            key={c.phone}
                            onClick={() => toggleContact(c.phone)}
                            className={`p-2 rounded-lg border cursor-pointer transition-all flex items-center justify-between ${
                              isChecked
                                ? "border-emerald-500/40 bg-emerald-500/10 text-foreground"
                                : "border-border/40 hover:bg-muted/30 text-muted-foreground"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {}}
                                className="w-3.5 h-3.5 rounded text-emerald-500 accent-emerald-500 shrink-0"
                              />
                              <div className="w-6 h-6 rounded-full bg-emerald-500/20 text-emerald-400 font-bold text-[10px] flex items-center justify-center shrink-0">
                                {c.name.charAt(0).toUpperCase()}
                              </div>
                              <div className="truncate">
                                <span className="font-semibold text-xs text-foreground block truncate">
                                  {c.name}
                                </span>
                                <span className="text-[10px] font-mono text-muted-foreground">
                                  +{c.phone}
                                </span>
                              </div>
                            </div>
                            {c.isBusiness && (
                              <Badge variant="outline" className="text-[9px] border-amber-500/30 text-amber-400 px-1 py-0">
                                Biz
                              </Badge>
                            )}
                          </div>
                        )
                      })
                    )}
                  </div>

                  {/* Summary Bar */}
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1">
                    <span className="flex items-center gap-1.5 font-mono">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>
                        <strong className="text-emerald-400 font-bold">{selectedContacts.size}</strong> of {contacts.length} contacts selected
                      </span>
                    </span>
                    <span className="flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                      <span>Sender auto-included</span>
                    </span>
                  </div>
                </div>
              )}

              {/* Sub-panel 3: Self Preview Mode */}
              {audienceMode === "self" && (
                <div className="p-3.5 rounded-xl border border-sky-500/30 bg-sky-500/10 flex items-center gap-3">
                  <Smartphone className="w-8 h-8 text-sky-400 shrink-0" />
                  <div className="space-y-0.5">
                    <strong className="font-bold text-foreground block text-xs">
                      Self-Preview Mode Active
                    </strong>
                    <span className="text-[11px] text-muted-foreground block leading-relaxed">
                      This status banner will be delivered directly to your connected WhatsApp mobile device. You will see it immediately in your WhatsApp <strong>&quot;Updates / My Status&quot;</strong> without broadcasting to customers.
                    </span>
                  </div>
                </div>
              )}

              {/* Sub-panel 4: Custom Numbers */}
              {audienceMode === "custom" && (
                <div className="space-y-1.5 p-3 rounded-xl border border-border/60 bg-muted/20">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                      <ListOrdered className="w-3.5 h-3.5 text-amber-400" />
                      <span>Enter Phone Numbers</span>
                    </label>
                    <Badge variant="outline" className="text-[10px] font-mono border-amber-500/30 text-amber-400">
                      {parsedCustomNumbers.length} numbers parsed
                    </Badge>
                  </div>
                  <textarea
                    rows={4}
                    placeholder="e.g. 919876543210, 918016181551&#10;918250360136"
                    value={customNumbers}
                    onChange={(e) => setCustomNumbers(e.target.value)}
                    className="w-full rounded-xl border border-border/60 bg-background p-2.5 text-xs font-mono shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 leading-relaxed"
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Enter numbers with country code without &apos;+&apos; (e.g. 91 for India), separated by commas or newlines.
                  </p>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-border/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-muted/20">
              <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground select-none">
                <input
                  type="checkbox"
                  checked={rememberPreference}
                  onChange={(e) => setRememberPreference(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-emerald-500 accent-emerald-500"
                />
                <span>Remember audience preference</span>
              </label>

              <div className="flex items-center gap-2 ms-auto">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAudienceModal(false)}
                  className="h-9 text-xs"
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  onClick={submitPostStatus}
                  disabled={postingStatus}
                  className="h-9 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-bold gap-1.5 cursor-pointer shadow-sm"
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  <span>{postingStatus ? "Publishing Status..." : "Post Status"}</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
