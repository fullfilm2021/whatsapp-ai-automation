import { useState, useEffect, useRef } from "react"
import { useNavigate } from "react-router-dom"
import {
  Smartphone,
  QrCode,
  KeyRound,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Plus,
  Power,
  Unplug,
  Settings as SettingsIcon,
  Bot,
  Mic,
  Megaphone,
  Phone,
  Copy,
  Check,
  Search,
  ExternalLink,
  ShieldCheck,
  Send,
  Users,
  Sparkles,
  ChevronRight,
  UserPlus,
  Radio,
  Clock,
  CheckCheck,
  Forward,
  Timer,
  ListFilter,
  Store,
  Laptop,
  Headphones,
  RotateCcw,
  X,
  ToggleLeft,
  ToggleRight
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { wsService } from "@/lib/websocket"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface SessionItem {
  id: string | number
  session_id: string
  sessionId?: string
  name: string
  phone_number?: string
  phoneNumber?: string
  status: "CONNECTED" | "DISCONNECTED" | "INITIALIZING" | "QR_READY" | string
  img_url?: string
  device_platform?: string
  device_pushname?: string
  webhook_url?: string
  webhook_secret?: string
  custom_prompt?: string
  human_agent_phone?: string | null
  gemini_api_key?: string
  tts_enabled?: number | boolean
  gemini_enabled?: number | boolean
  job_alert_enabled?: number | boolean
  job_subscribers_count?: number
}

interface Subscriber {
  id: string | number
  phone_number: string
  name?: string
  is_active: number | boolean
  subscribed_at?: string
  last_notified_at?: string
}

export function Sessions() {
  const navigate = useNavigate()
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [loading, setLoading] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Current User
  const currentUser = (() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "null")
    } catch {
      return null
    }
  })()
  const isAdmin = currentUser?.role === "admin"

  // 1. Create Session Modal State
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [createName, setCreateName] = useState("")
  const [createWebhook, setCreateWebhook] = useState("")
  const [createTts, setCreateTts] = useState(true)
  const [createPrompt, setCreatePrompt] = useState("")
  const [createGeminiKey, setCreateGeminiKey] = useState("")
  const [submittingCreate, setSubmittingCreate] = useState(false)

  // 2. QR & Pairing Code Modal State
  const [showQrModal, setShowQrModal] = useState(false)
  const [qrModalTab, setQrModalTab] = useState<"qr" | "pairing">("qr")
  const [activeSessionId, setActiveSessionId] = useState<string>("")
  const [activeQrImage, setActiveQrImage] = useState<string | null>(null)
  const [pairingPhone, setPairingPhone] = useState("")
  const [pairingCode, setPairingCode] = useState<string | null>(null)
  const [generatingPairing, setGeneratingPairing] = useState(false)
  const [copiedPairing, setCopiedPairing] = useState(false)
  const qrModalTargetRef = useRef({ open: false, sessionId: "" })

  useEffect(() => {
    qrModalTargetRef.current = { open: showQrModal, sessionId: activeSessionId }
  }, [showQrModal, activeSessionId])

  // 3. AI Persona Modal State
  const [showPromptModal, setShowPromptModal] = useState(false)
  const [promptSessionId, setPromptSessionId] = useState<string>("")
  const [promptSessionName, setPromptSessionName] = useState<string>("")
  const [customPromptText, setCustomPromptText] = useState("")
  const [sessionGeminiKey, setSessionGeminiKey] = useState("")
  const [humanAgentPhone, setHumanAgentPhone] = useState("")
  const [savingPrompt, setSavingPrompt] = useState(false)

  // 4. Session Settings Modal State
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [settingsSessionId, setSettingsSessionId] = useState<string>("")
  const [editName, setEditName] = useState("")
  const [editWebhook, setEditWebhook] = useState("")
  const [editSecret, setEditSecret] = useState("")
  const [savingSettings, setSavingSettings] = useState(false)

  // 5. Subscribers & Broadcast Modal State
  const [showSubModal, setShowSubModal] = useState(false)
  const [subSessionId, setSubSessionId] = useState<string>("")
  const [subSessionName, setSubSessionName] = useState<string>("")
  const [subModalTab, setSubModalTab] = useState<"list" | "broadcast" | "tracker">("list")
  const [subscribers, setSubscribers] = useState<Subscriber[]>([])
  const [loadingSubs, setLoadingSubs] = useState(false)
  const [subSearch, setSubSearch] = useState("")
  const [newSubPhone, setNewSubPhone] = useState("")
  const [newSubName, setNewSubName] = useState("")
  const [addingSub, setAddingSub] = useState(false)

  // Broadcast Form in Sub Modal
  const [bcastTitle, setBcastTitle] = useState("")
  const [bcastCategory, setBcastCategory] = useState("job")
  const [bcastMessage, setBcastMessage] = useState("")
  const [broadcasting, setBroadcasting] = useState(false)
  const [broadcastStatus, setBroadcastStatus] = useState<any>(null)
  const [bcastFilter, setBcastFilter] = useState<"sent" | "pending" | "all">("sent")
  const [bcastSearch, setBcastSearch] = useState("")
  const [activeBroadcastMap, setActiveBroadcastMap] = useState<Record<string, any>>({})

  // 6. DP Lightbox
  const [lightboxImg, setLightboxImg] = useState<string | null>(null)
  const [lightboxTitle, setLightboxTitle] = useState<string>("")

  // Load Sessions from REST API
  const loadSessions = async (isManual = false) => {
    if (isManual) setLoading(true)
    try {
      const res = await api.get("/sessions")
      const list = res.data?.data || res.data?.sessions || res.data || []
      setSessions(Array.isArray(list) ? list : [])
      if (isManual) toast.success("WhatsApp sessions refreshed!")
    } catch (err: any) {
      toast.error("Failed to load sessions: " + (err.message || "Network Error"))
    } finally {
      if (isManual) setLoading(false)
    }
  }

  useEffect(() => {
    loadSessions()

    // Realtime QR code receiver: only update if user explicitly opened the QR modal for this session
    const unsubQr = wsService.on("qr_update", (data) => {
      const target = qrModalTargetRef.current
      if (data && data.qr && target.open && (!target.sessionId || target.sessionId === data.sessionId)) {
        setActiveQrImage(data.qr)
        if (data.sessionId && !target.sessionId) setActiveSessionId(data.sessionId)
      }
    })

    // Realtime Pairing Code receiver: only update if modal is open for this session
    const unsubPairing = wsService.on("pairing_code", (data) => {
      const target = qrModalTargetRef.current
      if (data && data.code && target.open && (!data.sessionId || !target.sessionId || target.sessionId === data.sessionId)) {
        setPairingCode(data.code)
        setQrModalTab("pairing")
        toast.success(`Pairing Code: ${data.code}`)
      }
    })

    // Realtime Connection status hook
    const unsubStatus = wsService.on("connection_status", (data) => {
      loadSessions()
      const target = qrModalTargetRef.current
      if (data && data.status === "CONNECTED") {
        if (target.open && (!data.sessionId || target.sessionId === data.sessionId)) {
          setShowQrModal(false)
        }
        toast.success("WhatsApp session connected successfully!")
      }
    })

    // Realtime Broadcast Progress & Completed
    const unsubBcastProgress = wsService.on("job_broadcast_progress", (data) => {
      if (!data) return
      if (data.sessionId) {
        setActiveBroadcastMap((prev) => ({ ...prev, [data.sessionId]: data }))
      }
      setBroadcastStatus((prev: any) => {
        if (!prev || prev.sessionId === data.sessionId) {
          return data
        }
        return prev
      })
    })

    const unsubBcastCompleted = wsService.on("job_broadcast_completed", (data) => {
      if (!data) return
      if (data.sessionId) {
        setActiveBroadcastMap((prev) => {
          const next = { ...prev }
          delete next[data.sessionId]
          return next
        })
      }
      setBroadcastStatus((prev: any) => {
        if (!prev || prev.sessionId === data.sessionId) {
          return data
        }
        return prev
      })
      toast.success(`Broadcast finished! Delivered to ${data.sentCount || 0} subscribers.`)
    })

    return () => {
      unsubQr()
      unsubPairing()
      unsubStatus()
      unsubBcastProgress()
      unsubBcastCompleted()
    }
  }, [])

  // Auto-poll active QR connection
  useEffect(() => {
    if (!showQrModal || !activeSessionId) return

    const timer = setInterval(async () => {
      try {
        const res = await api.get("/sessions")
        const list = res.data?.data || res.data?.sessions || res.data || []
        const current = list.find(
          (s: any) => (s.session_id || s.sessionId) === activeSessionId
        )
        if (current) {
          if (current.status === "CONNECTED") {
            setShowQrModal(false)
            toast.success(`Session connected: ${current.phone_number || current.name}`)
            loadSessions()
          } else if (current.qr_code && current.qr_code !== activeQrImage) {
            setActiveQrImage(current.qr_code)
          }
        }
      } catch (e) {}
    }, 2500)

    return () => clearInterval(timer)
  }, [showQrModal, activeSessionId, activeQrImage])

  // Connect Session Action
  const handleConnect = async (sessionId: string) => {
    setActiveSessionId(sessionId)
    setActiveQrImage(null)
    setPairingCode(null)
    setPairingPhone("")
    setShowQrModal(true)
    setQrModalTab("qr")

    try {
      toast.info("Connecting WhatsApp instance & fetching pairing QR...")
      const res = await api.post(`/sessions/${sessionId}/connect`)
      if (res.data?.status === "CONNECTED") {
        setShowQrModal(false)
        toast.success("Session is already CONNECTED!")
        loadSessions()
      } else if (res.data?.qr) {
        setActiveQrImage(res.data.qr)
      }
    } catch (err: any) {
      toast.error(err.message || "Connection error")
    }
  }

  // Disconnect Session Action
  const handleDisconnect = async (sessionId: string) => {
    const confirmed = await modalConfirm({
      title: "Disconnect WhatsApp Session",
      message: `Are you sure you want to disconnect / log out session "${sessionId}"?`,
      type: "warning",
      confirmText: "Disconnect",
    })
    if (!confirmed) return
    try {
      await api.post(`/sessions/${sessionId}/disconnect`)
      toast.info("Session disconnected successfully")
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to disconnect session")
    }
  }

  // Delete Session Action
  const handleDeleteSession = async (sessionId: string) => {
    const confirmed = await modalConfirm({
      title: "Delete WhatsApp Session",
      message: `Are you sure you want to completely delete session "${sessionId}" and its credentials?`,
      type: "danger",
      confirmText: "Delete Session",
    })
    if (!confirmed) return
    try {
      await api.delete(`/sessions/${sessionId}`)
      toast.success("Session deleted successfully")
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete session")
    }
  }

  // Toggle Switches
  const handleToggleAi = async (sessionId: string, currentVal: boolean, name: string) => {
    const nextVal = !currentVal
    try {
      await api.patch(`/sessions/${sessionId}/toggle-gemini`, { enabled: nextVal })
      toast.success(`AI Auto-Reply ${nextVal ? "ENABLED" : "DISABLED"} for ${name || sessionId}`)
      setSessions((prev) =>
        prev.map((s) =>
          (s.session_id || s.sessionId) === sessionId
            ? { ...s, gemini_enabled: nextVal ? 1 : 0 }
            : s
        )
      )
    } catch (err: any) {
      toast.error(err.message || "Failed to toggle AI Auto-Reply")
      loadSessions()
    }
  }

  const handleToggleTts = async (sessionId: string, currentVal: boolean, name: string) => {
    const nextVal = !currentVal
    try {
      await api.patch(`/sessions/${sessionId}/toggle-tts`, { enabled: nextVal })
      toast.success(`Voice Reply ${nextVal ? "ENABLED" : "DISABLED"} for ${name || sessionId}`)
      setSessions((prev) =>
        prev.map((s) =>
          (s.session_id || s.sessionId) === sessionId
            ? { ...s, tts_enabled: nextVal ? 1 : 0 }
            : s
        )
      )
    } catch (err: any) {
      toast.error(err.message || "Failed to toggle Voice Reply")
      loadSessions()
    }
  }

  const handleToggleJobAlert = async (sessionId: string, currentVal: boolean, name: string) => {
    const nextVal = !currentVal
    try {
      await api.patch(`/sessions/${sessionId}/toggle-job-alert`, { enabled: nextVal })
      toast.success(`Job Alert ${nextVal ? "ENABLED" : "DISABLED"} for ${name || sessionId}`)
      setSessions((prev) =>
        prev.map((s) =>
          (s.session_id || s.sessionId) === sessionId
            ? { ...s, job_alert_enabled: nextVal ? 1 : 0 }
            : s
        )
      )
    } catch (err: any) {
      toast.error(err.message || "Failed to toggle Job Alert")
      loadSessions()
    }
  }

  // Request 8-Digit Pairing Code
  const requestPairingCode = async () => {
    if (!activeSessionId) return
    const cleanNumber = pairingPhone.trim().replace(/[^0-9]/g, "")
    if (!cleanNumber || cleanNumber.length < 10) {
      toast.warning("Please enter a valid 10-digit WhatsApp phone number.")
      return
    }

    setGeneratingPairing(true)
    try {
      toast.info("Requesting 8-digit Pairing Code from WhatsApp server...")
      const res = await api.get(
        `/sessions/${activeSessionId}/pairing-code?phoneNumber=${encodeURIComponent(cleanNumber)}`
      )
      const code = res.data?.pairingCode || res.data?.data?.pairingCode
      if (code) {
        setPairingCode(code)
        toast.success(`Pairing code generated: ${code}`)
      } else {
        toast.info("Pairing code requested, please wait 2 seconds...")
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to generate pairing code")
    } finally {
      setGeneratingPairing(false)
    }
  }

  const copyPairingCode = () => {
    if (!pairingCode) return
    navigator.clipboard.writeText(pairingCode)
    setCopiedPairing(true)
    toast.success("Pairing code copied to clipboard!")
    setTimeout(() => setCopiedPairing(false), 2000)
  }

  // Create Session Submit
  const handleCreateSessionSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!createName.trim()) return

    setSubmittingCreate(true)
    try {
      const res = await api.post("/sessions", {
        name: createName.trim(),
        webhookUrl: createWebhook.trim() || undefined,
        customPrompt: createPrompt.trim() || undefined,
        geminiApiKey: createGeminiKey.trim() || undefined,
        ttsEnabled: createTts,
      })
      toast.success(`Session '${createName}' created successfully! Connecting...`)
      setShowCreateModal(false)
      setCreateName("")
      setCreateWebhook("")
      setCreatePrompt("")
      setCreateGeminiKey("")
      const createdId = res.data?.session?.session_id || res.data?.sessionId || res.data?.data?.session_id
      if (createdId) {
        setActiveSessionId(createdId)
        setActiveQrImage(res.data?.qr || null)
        setPairingCode(null)
        setQrModalTab("qr")
        setShowQrModal(true)
      }
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to create session")
    } finally {
      setSubmittingCreate(false)
    }
  }

  // Open AI Persona Modal
  const openPromptModal = async (s: SessionItem) => {
    const rawId = s.session_id || s.sessionId || String(s.id)
    setPromptSessionId(rawId)
    setPromptSessionName(s.name || rawId)
    setCustomPromptText(s.custom_prompt || "")
    setSessionGeminiKey(s.gemini_api_key || "")
    setHumanAgentPhone(s.human_agent_phone || "")
    setShowPromptModal(true)

    try {
      const res = await api.get(`/sessions/${rawId}/prompt`)
      if (res.data) {
        if (res.data.custom_prompt !== undefined) setCustomPromptText(res.data.custom_prompt || "")
        if (res.data.gemini_api_key !== undefined) setSessionGeminiKey(res.data.gemini_api_key || "")
        if (res.data.human_agent_phone !== undefined) setHumanAgentPhone(res.data.human_agent_phone || "")
      }
    } catch (e) {}
  }

  const handleSavePrompt = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!promptSessionId) return

    setSavingPrompt(true)
    try {
      await api.put(`/sessions/${promptSessionId}/prompt`, {
        customPrompt: customPromptText.trim() || null,
        geminiApiKey: sessionGeminiKey.trim() || null,
        humanAgentPhone: humanAgentPhone.trim() || null,
      })
      toast.success("AI Persona & custom keys updated successfully!")
      setShowPromptModal(false)
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to update AI prompt")
    } finally {
      setSavingPrompt(false)
    }
  }

  const applyPromptPreset = (type: string) => {
    if (type === "cyber_cafe") {
      setCustomPromptText(
        `You are a polite, helpful, and welcoming AI assistant chatting on WhatsApp for "Avinandan eServices" (Cyber Cafe & Online Digital Services). Always respond in a natural, friendly tone. Help customers with Xerox, Photo Print, Document Printout, Online Form Fill-up, Certificate Applications, Electricity Bill checks, and General Inquiries. Promptly ask for clear PDFs/images when they request printing.`
      )
    } else if (type === "personal_engineer") {
      setCustomPromptText(
        `You are a polite, warm, respectful, and highly natural AI assistant chatting on WhatsApp on behalf of Avinandan Jana (Computer Science Engineer & Business Owner). Always respond in a natural, human-like conversational tone—just like a real person texting on WhatsApp. Keep replies friendly, clear, concise, and helpful.`
      )
    } else if (type === "customer_support") {
      setCustomPromptText(
        `You are an energetic, polite, and attentive Customer Support & Sales Assistant chatting on WhatsApp. Greet clients warmly, assist them with product questions, catalog inquiries, order status, and helpful recommendations.`
      )
    } else if (type === "clear") {
      setCustomPromptText("")
    }
  }

  // Open Settings Modal
  const openSettingsModal = (s: SessionItem) => {
    const rawId = s.session_id || s.sessionId || String(s.id)
    setSettingsSessionId(rawId)
    setEditName(s.name || "")
    setEditWebhook(s.webhook_url || "")
    setEditSecret(s.webhook_secret || "")
    setShowSettingsModal(true)
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!settingsSessionId) return

    setSavingSettings(true)
    try {
      await api.patch(`/sessions/${settingsSessionId}/settings`, {
        name: editName.trim(),
        webhookUrl: editWebhook.trim() || null,
        webhookSecret: editSecret.trim() || null,
      })
      toast.success("Session settings updated successfully!")
      setShowSettingsModal(false)
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to save settings")
    } finally {
      setSavingSettings(false)
    }
  }

  // Open Subscribers Modal
  const openSubscribersModal = (s: SessionItem, tab: "list" | "broadcast" | "tracker" = "list") => {
    const rawId = s.session_id || s.sessionId || String(s.id)
    setSubSessionId(rawId)
    setSubSessionName(s.name || rawId)
    setSubModalTab(tab)
    setShowSubModal(true)
    loadSubscribers(rawId)
  }

  const loadSubscribers = async (sessionId: string) => {
    setLoadingSubs(true)
    try {
      const res = await api.get(`/sessions/${sessionId}/job-subscribers`)
      const list = res.data?.data || res.data || []
      setSubscribers(Array.isArray(list) ? list : [])
    } catch (err: any) {
      toast.error("Failed to load subscribers")
    } finally {
      setLoadingSubs(false)
    }
  }

  const handleAddSubscriber = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subSessionId || !newSubPhone.trim()) return

    setAddingSub(true)
    try {
      await api.post(`/sessions/${subSessionId}/job-subscribers`, {
        phoneNumber: newSubPhone.trim(),
        phone: newSubPhone.trim(),
        name: newSubName.trim() || undefined,
      })
      toast.success("Subscriber added!")
      setNewSubPhone("")
      setNewSubName("")
      loadSubscribers(subSessionId)
    } catch (err: any) {
      toast.error(err.message || "Failed to add subscriber")
    } finally {
      setAddingSub(false)
    }
  }

  const handleDeleteSubscriber = async (subId: string | number) => {
    const confirmed = await modalConfirm({
      title: "Remove Subscriber",
      message: "Are you sure you want to remove this alert subscriber?",
      type: "warning",
      confirmText: "Remove",
    })
    if (!confirmed) return
    try {
      await api.delete(`/sessions/${subSessionId}/job-subscribers/${subId}`)
      toast.success("Subscriber removed")
      loadSubscribers(subSessionId)
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete subscriber")
    }
  }

  const handleToggleSubscriber = async (subId: string | number) => {
    try {
      await api.patch(`/sessions/${subSessionId}/job-subscribers/${subId}/toggle`)
      toast.success("Subscriber status updated")
      loadSubscribers(subSessionId)
      loadSessions()
    } catch (err: any) {
      toast.error(err.message || "Failed to toggle subscriber status")
    }
  }

  const handleSendNoticeBroadcast = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subSessionId || !bcastTitle.trim()) return

    setBroadcasting(true)
    try {
      toast.info("Initiating safe anti-ban notice broadcast to all active subscribers...")
      await api.post(`/sessions/${subSessionId}/job-broadcast`, {
        title: bcastTitle.trim(),
        category: bcastCategory,
        message: bcastMessage.trim() || undefined,
      })
      toast.success("Notice broadcast queued for subscribers!")
      setBcastTitle("")
      setBcastMessage("")
      setSubModalTab("tracker")
      pollBroadcastStatus(subSessionId)
    } catch (err: any) {
      toast.error(err.message || "Failed to broadcast notice")
    } finally {
      setBroadcasting(false)
    }
  }

  const pollBroadcastStatus = async (sessionId: string) => {
    if (!sessionId) return
    try {
      const res = await api.get(`/sessions/${sessionId}/job-broadcast/status`)
      const data = res.data?.data || res.data
      if (data && (data.status || data.jobTitle)) {
        setBroadcastStatus(data)
        if (data.status === "IN_PROGRESS") {
          setActiveBroadcastMap((prev) => ({ ...prev, [sessionId]: data }))
        } else {
          setActiveBroadcastMap((prev) => {
            const next = { ...prev }
            delete next[sessionId]
            return next
          })
        }
      } else {
        setBroadcastStatus(null)
      }
    } catch (e) {
      console.warn("[Broadcast Status Fetch Error]", e)
    }
  }

  const formatEta = (seconds?: number) => {
    if (!seconds || seconds <= 0) return "0s"
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    if (m > 0) return `~${m}m ${s}s`
    return `~${s}s`
  }

  // Auto-poll broadcast status when modal is open on tracker tab
  useEffect(() => {
    if (!showSubModal || subModalTab !== "tracker" || !subSessionId) return

    pollBroadcastStatus(subSessionId)
    const timer = setInterval(() => {
      pollBroadcastStatus(subSessionId)
    }, 3000)

    return () => clearInterval(timer)
  }, [showSubModal, subModalTab, subSessionId])

  const copySessionId = (id: string) => {
    navigator.clipboard.writeText(id)
    setCopiedId(id)
    toast.success("Session ID copied to clipboard!")
    setTimeout(() => setCopiedId(null), 2000)
  }

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-primary" />
            WhatsApp Sessions
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Manage multi-device accounts with individual AI personas & TTS
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadSessions(true)}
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

      {/* Sessions Grid */}
      {sessions.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-16 text-center text-muted-foreground">
            <Smartphone className="w-12 h-12 mx-auto text-muted-foreground/30 mb-3" />
            <h4 className="font-bold text-sm text-foreground">No WhatsApp Sessions Found</h4>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto mt-1 mb-4">
              Create your first session to link your phone via QR code or 8-digit Pairing Code.
            </p>
            <Button size="sm" onClick={() => setShowCreateModal(true)} className="gap-1.5">
              <Plus className="w-4 h-4" />
              Create Session
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {sessions.map((s) => {
            const rawId = s.session_id || s.sessionId || String(s.id)
            const isConnected = (s.status || "").toUpperCase() === "CONNECTED"
            const rawPhone = s.phone_number || s.phoneNumber || ""
            const sessionName = s.name || s.device_pushname || (rawPhone ? `+${String(rawPhone).replace("+", "")}` : rawId)
            const phoneFormatted = rawPhone ? `+${String(rawPhone).replace("+", "")}` : "No phone linked"
            const hasCustomPrompt = Boolean(s.custom_prompt && s.custom_prompt.trim())
            const isTtsOn = Boolean(s.tts_enabled)
            const isAiOn = Boolean(s.gemini_enabled)
            const isJobAlertOn = Boolean(s.job_alert_enabled)
            const subCount = Number(s.job_subscribers_count || 0)
            const platform = s.device_platform || "WhatsApp Multi-Device"
            const initials = sessionName.trim().slice(0, 2).toUpperCase() || "WA"

            return (
              <Card
                key={rawId}
                className="flex flex-col justify-between hover:border-primary/40 transition-all shadow-sm"
              >
                <CardContent className="p-4 space-y-3 flex-1 flex flex-col justify-between">
                  <div>
                    {/* Top Row: Avatar & Connection Status */}
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div className="flex items-center gap-3 truncate">
                        {s.img_url ? (
                          <img
                            src={s.img_url}
                            alt={sessionName}
                            onClick={() => {
                              setLightboxImg(s.img_url || null)
                              setLightboxTitle(sessionName)
                            }}
                            className="w-11 h-11 rounded-full object-cover border-2 border-emerald-500/40 cursor-pointer shadow-sm shrink-0"
                            title="Click to view full DP"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/30 flex items-center justify-center font-bold text-sm shrink-0 shadow-sm">
                            {initials}
                          </div>
                        )}
                        <div className="truncate">
                          <h4 className="font-bold text-sm text-foreground truncate">{sessionName}</h4>
                          <span className="text-xs font-mono text-emerald-500 flex items-center gap-1 font-semibold truncate">
                            <Phone className="w-3 h-3" /> {phoneFormatted}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <Badge
                          variant={isConnected ? "default" : "secondary"}
                          className="text-[10px] font-mono"
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full mr-1 ${
                              isConnected ? "bg-emerald-400 animate-pulse" : "bg-muted-foreground"
                            }`}
                          />
                          {isConnected ? "CONNECTED" : "OFFLINE"}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="text-[9px] font-mono py-0 text-muted-foreground"
                        >
                          {hasCustomPrompt ? "Custom AI" : "Default AI"}
                        </Badge>
                      </div>
                    </div>

                    {/* Meta Row: Session ID & Device Platform */}
                    <div className="py-2 border-y border-border/40 text-[11px] text-muted-foreground space-y-1">
                      <div className="flex items-center justify-between font-mono">
                        <span className="truncate">ID: <code className="text-foreground">{rawId}</code></span>
                        <button
                          onClick={() => copySessionId(rawId)}
                          className="hover:text-foreground p-0.5"
                          title="Copy session ID"
                        >
                          {copiedId === rawId ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-1.5 py-0.2 rounded bg-muted/60 text-[10px] font-mono">
                          {platform}
                        </span>
                        {s.webhook_url && (
                          <span className="truncate text-[10px] font-mono text-muted-foreground" title={s.webhook_url}>
                            Webhook: {s.webhook_url}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Interactive Switches */}
                    <div className="space-y-1.5 pt-2">
                      {/* 1. AI Auto-Reply Switch */}
                      <div className="flex items-center justify-between p-2 rounded-lg border border-border/40 bg-background/50 text-xs">
                        <div className="flex items-center gap-2">
                          <Bot className={`w-4 h-4 ${isAiOn ? "text-primary" : "text-muted-foreground"}`} />
                          <div>
                            <span className={`font-semibold block ${isAiOn ? "text-primary" : "text-muted-foreground"}`}>
                              AI Auto-Reply ({isAiOn ? "ON" : "OFF"})
                            </span>
                            <span className="text-[10px] text-muted-foreground">Gemini Smart Bot</span>
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(isAiOn)}
                          onChange={() => handleToggleAi(rawId, Boolean(isAiOn), sessionName)}
                          className="toggle-checkbox h-4 w-8 rounded-full accent-primary cursor-pointer"
                        />
                      </div>

                      {/* 2. Voice Reply (TTS) Switch */}
                      <div className="flex items-center justify-between p-2 rounded-lg border border-border/40 bg-background/50 text-xs">
                        <div className="flex items-center gap-2">
                          <Mic className={`w-4 h-4 ${isTtsOn ? "text-emerald-500" : "text-muted-foreground"}`} />
                          <div>
                            <span className={`font-semibold block ${isTtsOn ? "text-emerald-500" : "text-muted-foreground"}`}>
                              Voice Reply ({isTtsOn ? "ON" : "OFF"})
                            </span>
                            <span className="text-[10px] text-muted-foreground">Gemini Flash TTS</span>
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={Boolean(isTtsOn)}
                          onChange={() => handleToggleTts(rawId, Boolean(isTtsOn), sessionName)}
                          className="toggle-checkbox h-4 w-8 rounded-full accent-emerald-500 cursor-pointer"
                        />
                      </div>

                      {/* 3. Job Alert & Scheme Broadcast Switch (Admin Only) */}
                      {isAdmin && (
                        <div className="flex items-center justify-between p-2 rounded-lg border border-amber-500/30 bg-amber-500/5 text-xs">
                          <div className="flex items-center gap-2 truncate">
                            <Megaphone className={`w-4 h-4 shrink-0 ${isJobAlertOn ? "text-amber-500" : "text-muted-foreground"}`} />
                            <div className="truncate">
                              <span className={`font-semibold block truncate ${isJobAlertOn ? "text-amber-500" : "text-muted-foreground"}`}>
                                Job & Scheme Alert ({isJobAlertOn ? "ON" : "OFF"})
                              </span>
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => openSubscribersModal(s, "list")}
                                  className="text-[10px] text-amber-500 hover:underline flex items-center gap-1 font-semibold"
                                >
                                  <Users className="w-3 h-3" />
                                  {subCount} {subCount === 1 ? "Subscriber" : "Subscribers"}
                                  <ChevronRight className="w-2.5 h-2.5" />
                                </button>
                                {activeBroadcastMap[rawId]?.status === "IN_PROGRESS" && (
                                  <button
                                    type="button"
                                    onClick={() => openSubscribersModal(s, "tracker")}
                                    className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-rose-500 text-white animate-pulse flex items-center gap-1 shadow-sm"
                                  >
                                    <Radio className="w-2.5 h-2.5 animate-spin" />
                                    Broadcasting ({activeBroadcastMap[rawId].sentCount || 0}/{activeBroadcastMap[rawId].totalSubscribers || 0})
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                          <input
                            type="checkbox"
                            checked={Boolean(isJobAlertOn)}
                            onChange={() => handleToggleJobAlert(rawId, Boolean(isJobAlertOn), sessionName)}
                            className="toggle-checkbox h-4 w-8 rounded-full accent-amber-500 cursor-pointer shrink-0 ml-2"
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Bottom Buttons */}
                  <div className="pt-3 border-t border-border/40 flex items-center justify-between gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleConnect(rawId)}
                      className="flex-1 text-xs h-8 text-emerald-500 border-emerald-500/30 hover:bg-emerald-500/10"
                      title="Connect / View QR Code"
                    >
                      <Power className="w-3.5 h-3.5 mr-1" />
                      Connect
                    </Button>

                    {isConnected && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDisconnect(rawId)}
                        className="text-xs h-8 px-2.5 text-amber-500 border-amber-500/30 hover:bg-amber-500/10"
                        title="Disconnect / Logout"
                      >
                        <Unplug className="w-3.5 h-3.5" />
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openSettingsModal(s)}
                      className="text-xs h-8 px-2.5"
                      title="Settings & Webhook"
                    >
                      <SettingsIcon className="w-3.5 h-3.5" />
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openPromptModal(s)}
                      className="text-xs h-8 px-2.5 text-primary border-primary/30 hover:bg-primary/10"
                      title="Custom AI Persona"
                    >
                      <Bot className="w-3.5 h-3.5" />
                    </Button>

                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => handleDeleteSession(rawId)}
                      className="text-xs h-8 px-2.5"
                      title="Delete Session"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* 1. Modal Create Session */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-lg bg-card shadow-2xl border-border max-h-[90vh] flex flex-col animate-in fade-in zoom-in-95">
            <CardHeader className="border-b border-border/40 py-3 px-5 flex flex-row items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-primary" />
                Create WhatsApp Session
              </CardTitle>
              <Button variant="ghost" size="sm" onClick={() => setShowCreateModal(false)} className="h-7 px-2">
                <X className="w-4 h-4" />
              </Button>
            </CardHeader>
            <CardContent className="p-5 overflow-y-auto space-y-4">
              {!isAdmin && (
                <div className={`text-[11px] p-2.5 rounded-md flex items-center justify-between border ${
                  sessions.length >= 5 
                    ? "bg-destructive/10 border-destructive/30 text-destructive font-medium" 
                    : "bg-muted/50 border-border text-muted-foreground"
                }`}>
                  <span>Account Limit: Up to 5 WhatsApp sessions</span>
                  <span className="font-semibold">{sessions.length}/5 used</span>
                </div>
              )}
              <form onSubmit={handleCreateSessionSubmit} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Session Name *</label>
                  <Input
                    required
                    placeholder="e.g. Cyber Cafe Support, Personal Tech"
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Webhook URL (Optional)</label>
                  <Input
                    type="url"
                    placeholder="https://yourdomain.com/webhook"
                    value={createWebhook}
                    onChange={(e) => setCreateWebhook(e.target.value)}
                  />
                </div>

                <div className="flex items-center justify-between p-3 rounded-lg border border-border/50 bg-muted/20">
                  <div>
                    <span className="text-xs font-bold text-emerald-500 block">
                      Voice Note Auto-Reply (Gemini TTS)
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Generates voice note audio responses via Edge/Gemini TTS
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={createTts}
                    onChange={(e) => setCreateTts(e.target.checked)}
                    className="toggle-checkbox h-4 w-8 rounded-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">
                    Individual AI Persona (Optional)
                  </label>
                  <textarea
                    rows={3}
                    placeholder="Leave empty for global persona, or enter number-specific instructions..."
                    value={createPrompt}
                    onChange={(e) => setCreatePrompt(e.target.value)}
                    className="w-full rounded-md border border-input bg-transparent p-2 text-xs font-mono shadow-sm focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span>Gemini API Key(s) (Optional)</span>
                    <Badge variant="outline" className="text-[10px] text-amber-500">Multi-Key Round-Robin</Badge>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Leave empty to inherit account key, or enter session keys..."
                    value={createGeminiKey}
                    onChange={(e) => setCreateGeminiKey(e.target.value)}
                    className="w-full rounded-md border border-input bg-transparent p-2 text-xs font-mono shadow-sm focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-border/40">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" type="submit" disabled={submittingCreate || (!isAdmin && sessions.length >= 5)}>
                    {submittingCreate ? "Creating..." : (!isAdmin && sessions.length >= 5 ? "Limit Reached (5/5)" : "Create & Connect")}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* 2. Modal QR / Pairing Code */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-md bg-card shadow-2xl border-border animate-in fade-in zoom-in-95 overflow-hidden">
            <CardHeader className="border-b border-border/40 py-3 px-4 flex flex-row items-center justify-between">
              <div className="flex items-center gap-1.5 p-1 rounded-lg bg-muted/40 border border-border/40">
                <button
                  type="button"
                  onClick={() => setQrModalTab("qr")}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                    qrModalTab === "qr"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5 inline mr-1" />
                  QR Code
                </button>
                <button
                  type="button"
                  onClick={() => setQrModalTab("pairing")}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                    qrModalTab === "pairing"
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5 inline mr-1" />
                  Pairing Code
                </button>
              </div>

              <button
                onClick={() => setShowQrModal(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </CardHeader>

            <CardContent className="p-5 text-center space-y-4">
              {qrModalTab === "qr" ? (
                <div className="space-y-3">
                  <div>
                    <h4 className="font-bold text-sm text-foreground flex items-center justify-center gap-1.5">
                      <QrCode className="w-4 h-4 text-emerald-500" />
                      Scan QR Code
                    </h4>
                    <p className="text-xs text-muted-foreground">Session: {activeSessionId}</p>
                  </div>

                  <div className="p-4 bg-white rounded-2xl shadow-xl inline-block border border-border">
                    {activeQrImage ? (
                      <img
                        src={
                          activeQrImage.startsWith("data:")
                            ? activeQrImage
                            : `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(
                                activeQrImage
                              )}`
                        }
                        alt="WhatsApp QR Code"
                        className="w-56 h-56 rounded-lg"
                      />
                    ) : (
                      <div className="w-56 h-56 flex flex-col items-center justify-center text-muted-foreground gap-2">
                        <RefreshCw className="w-8 h-8 animate-spin text-emerald-500" />
                        <span className="text-xs font-mono">Generating QR...</span>
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground flex items-center justify-center gap-1.5 flex-wrap">
                    <span>Open WhatsApp on your phone</span>
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/60 inline" />
                    <span>Linked Devices</span>
                    <ChevronRight className="w-3.5 h-3.5 text-muted-foreground/60 inline" />
                    <span>Link with phone number</span>
                  </p>
                </div>
              ) : (
                <div className="space-y-3 text-left">
                  <div>
                    <h4 className="font-bold text-sm text-foreground flex items-center gap-1.5">
                      <Phone className="w-4 h-4 text-primary" />
                      Link with Phone Number (8-Digit OTP)
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      No camera required. Enter your phone number to receive a pairing code.
                    </p>
                  </div>

                  <div className="flex gap-2">
                    <Input
                      placeholder="9876543210 (without country code)"
                      value={pairingPhone}
                      onChange={(e) => setPairingPhone(e.target.value)}
                      className="text-xs font-mono h-9"
                    />
                    <Button
                      size="sm"
                      onClick={requestPairingCode}
                      disabled={generatingPairing}
                      className="whitespace-nowrap text-xs h-9 gap-1"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {generatingPairing ? "Generating..." : "Get Code"}
                    </Button>
                  </div>

                  {pairingCode && (
                    <div className="p-4 rounded-xl border border-emerald-500/30 bg-emerald-500/5 text-center space-y-3">
                      <span className="text-[10px] font-bold text-muted-foreground uppercase font-mono tracking-wider">
                        Your 8-Digit Pairing Code
                      </span>
                      <div className="flex items-center justify-center gap-2">
                        <div className="text-2xl font-extrabold font-mono text-emerald-500 tracking-widest px-4 py-2 bg-background border border-emerald-500/40 rounded-lg shadow-sm">
                          {pairingCode}
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={copyPairingCode}
                          className="h-10 px-3 text-xs"
                        >
                          {copiedPairing ? (
                            <Check className="w-4 h-4 text-emerald-500" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </Button>
                      </div>

                      <div className="text-left text-xs text-muted-foreground space-y-1 p-2 rounded bg-background/50 border border-border/40">
                        <div className="flex items-center gap-1.5">
                          <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 font-bold text-[10px] flex items-center justify-center">1</span>
                          <span>Open <strong>WhatsApp</strong> on your phone</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 font-bold text-[10px] flex items-center justify-center">2</span>
                          <span>Tap <strong>Linked Devices</strong> <ChevronRight className="w-3.5 h-3.5 inline mx-0.5 text-muted-foreground" /> <strong>Link with phone number instead</strong></span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="w-4 h-4 rounded-full bg-emerald-500/20 text-emerald-500 font-bold text-[10px] flex items-center justify-center">3</span>
                          <span>Enter the 8-digit code shown above</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* 3. Modal Session AI Persona & Keys */}
      {showPromptModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-lg bg-card shadow-2xl border-border max-h-[90vh] flex flex-col animate-in fade-in zoom-in-95">
            <CardHeader className="border-b border-border/40 py-3 px-5 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Bot className="w-5 h-5 text-primary" />
                  AI Persona: {promptSessionName}
                </CardTitle>
                <p className="text-xs text-muted-foreground font-mono">Session ID: {promptSessionId}</p>
              </div>
              <button
                onClick={() => setShowPromptModal(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </CardHeader>
            <CardContent className="p-5 overflow-y-auto space-y-4">
              <form onSubmit={handleSavePrompt} className="space-y-4">
                <div className="p-3 bg-primary/10 border border-primary/20 rounded-lg text-xs text-muted-foreground flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <span>
                    <strong>Number-Specific AI Persona:</strong> When clients message this WhatsApp number, the bot adopts this individual identity.
                  </span>
                </div>

                {/* Custom Keys */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span className="text-amber-500 font-bold">Custom Gemini API Key(s) for this Number</span>
                    <Badge variant="outline" className="text-[10px] text-amber-500">Round-Robin</Badge>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Leave empty to inherit account default key, or enter session keys..."
                    value={sessionGeminiKey}
                    onChange={(e) => setSessionGeminiKey(e.target.value)}
                    className="w-full rounded-md border border-input bg-transparent p-2 text-xs font-mono shadow-sm focus:outline-none"
                  />
                  <p className="text-[10px] text-muted-foreground">Multiple keys rotate automatically round-robin.</p>
                </div>

                {/* Quick Persona Templates */}
                <div className="space-y-1.5">
                  <label className="text-[10px] font-bold uppercase text-muted-foreground tracking-wider">
                    Quick Persona Templates
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => applyPromptPreset("cyber_cafe")}
                      className="text-xs h-7 gap-1"
                    >
                      <Store className="w-3.5 h-3.5" />
                      <span>Cyber Cafe</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => applyPromptPreset("personal_engineer")}
                      className="text-xs h-7 gap-1"
                    >
                      <Laptop className="w-3.5 h-3.5" />
                      <span>Tech Profile</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => applyPromptPreset("customer_support")}
                      className="text-xs h-7 gap-1"
                    >
                      <Headphones className="w-3.5 h-3.5" />
                      <span>Customer Support</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => applyPromptPreset("clear")}
                      className="text-xs h-7 text-destructive gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </Button>
                  </div>
                </div>

                {/* System Prompt */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-foreground">Custom System Instructions</label>
                    <span className="text-[10px] font-mono text-muted-foreground">{customPromptText.length} characters</span>
                  </div>
                  <textarea
                    rows={7}
                    placeholder="Example: You are a warm, helpful assistant for Avinandan eServices..."
                    value={customPromptText}
                    onChange={(e) => setCustomPromptText(e.target.value)}
                    className="w-full rounded-md border border-input bg-transparent p-3 text-xs font-mono shadow-sm focus:outline-none"
                  />
                </div>

                {/* Human Agent WhatsApp Handoff Numbers */}
                <div className="space-y-1.5 p-3 rounded-lg bg-emerald-500/5 border border-emerald-500/20">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Headphones className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Human Agent WhatsApp Numbers (Optional)</span>
                    </label>
                    <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">Multi-Agent • No Pause</span>
                  </div>
                  <Input
                    type="text"
                    placeholder="e.g. 919136800826, 919136800823 (comma separated)"
                    value={humanAgentPhone}
                    onChange={(e) => setHumanAgentPhone(e.target.value)}
                    className="h-8 text-xs font-mono"
                  />
                  <p className="text-[10px] text-muted-foreground leading-relaxed">
                    Add one or multiple comma-separated WhatsApp numbers. The main AI Chat model decides when a customer needs a human agent and sends a complete lead &amp; chat summary to all listed numbers without pausing the chat.
                  </p>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-border/40">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowPromptModal(false)}>
                    Close
                  </Button>
                  <Button size="sm" type="submit" disabled={savingPrompt}>
                    {savingPrompt ? "Saving..." : "Save AI Settings"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* 4. Modal Session Settings */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-md bg-card shadow-2xl border-border animate-in fade-in zoom-in-95">
            <CardHeader className="border-b border-border/40 py-3 px-5 flex flex-row items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <SettingsIcon className="w-5 h-5 text-primary" />
                Session Webhook & Settings
              </CardTitle>
              <button
                onClick={() => setShowSettingsModal(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </CardHeader>
            <CardContent className="p-5 space-y-3">
              <form onSubmit={handleSaveSettings} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Session Name *</label>
                  <Input
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Webhook URL (Optional)</label>
                  <Input
                    type="url"
                    placeholder="https://example.com/webhook.php"
                    value={editWebhook}
                    onChange={(e) => setEditWebhook(e.target.value)}
                  />
                  <p className="text-[10px] text-muted-foreground">Incoming messages will be forwarded via HTTP POST.</p>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Webhook Secret (Optional)</label>
                  <Input
                    placeholder="Optional HMAC SHA256 secret key"
                    value={editSecret}
                    onChange={(e) => setEditSecret(e.target.value)}
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-border/40">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowSettingsModal(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" type="submit" disabled={savingSettings}>
                    {savingSettings ? "Saving..." : "Save Settings"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}

      {/* 5. Modal Subscribers & Custom Notice Broadcast */}
      {showSubModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-4xl bg-card shadow-2xl border-border max-h-[92vh] flex flex-col animate-in fade-in zoom-in-95">
            <CardHeader className="border-b border-border/40 py-3 px-5 flex flex-row items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-full bg-amber-500/10 text-amber-500 shrink-0">
                  <Megaphone className="w-5 h-5" />
                </div>
                <div>
                  <CardTitle className="text-base font-bold text-foreground">Job & Scheme Subscribers</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Session: <span className="font-semibold text-foreground">{subSessionName || subSessionId}</span>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSubModal(false)}
                className="p-1 rounded-lg hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </CardHeader>

            <CardContent className="p-5 overflow-y-auto space-y-4">
              {/* Segmented Navigation Bar */}
              <div className="flex items-center gap-1 p-1 rounded-lg bg-muted/40 border border-border/40">
                <button
                  type="button"
                  onClick={() => setSubModalTab("list")}
                  className={`flex-1 py-2 rounded-md text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                    subModalTab === "list"
                      ? "bg-amber-500 text-black shadow-sm font-bold"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>
                    Subscribers ({subscribers.filter((s) => s.is_active === 1 || Boolean(s.is_active)).length} / {subscribers.length})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setSubModalTab("broadcast")}
                  className={`flex-1 py-2 rounded-md text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                    subModalTab === "broadcast"
                      ? "bg-amber-500 text-black shadow-sm font-bold"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Notice</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSubModalTab("tracker")
                    pollBroadcastStatus(subSessionId)
                  }}
                  className={`flex-1 py-2 rounded-md text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 relative ${
                    subModalTab === "tracker"
                      ? "bg-amber-500 text-black shadow-sm font-bold"
                      : "text-muted-foreground hover:bg-muted"
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>Live Tracker</span>
                  {(broadcastStatus?.status === "IN_PROGRESS" || activeBroadcastMap[subSessionId]?.status === "IN_PROGRESS") && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-red-600 text-white shadow-[0_0_8px_rgba(220,53,69,0.7)] animate-pulse ml-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                      LIVE
                    </span>
                  )}
                </button>
              </div>

              {/* Tab 1: Subscribers List */}
              {subModalTab === "list" && (
                <div className="space-y-3">
                  <form onSubmit={handleAddSubscriber} className="flex gap-2">
                    <Input
                      required
                      placeholder="Mobile (e.g. 918016181551)"
                      value={newSubPhone}
                      onChange={(e) => setNewSubPhone(e.target.value)}
                      className="text-xs h-8 flex-1"
                    />
                    <Input
                      placeholder="Name (Optional)"
                      value={newSubName}
                      onChange={(e) => setNewSubName(e.target.value)}
                      className="text-xs h-8 flex-1"
                    />
                    <Button size="sm" type="submit" disabled={addingSub} className="h-8 text-xs gap-1 bg-amber-500 hover:bg-amber-600 text-black">
                      <UserPlus className="w-3.5 h-3.5" />
                      Add
                    </Button>
                  </form>

                  <div className="flex items-center justify-between gap-2">
                    <div className="relative flex-1">
                      <Search className="w-3 h-3 absolute left-2.5 top-2.5 text-muted-foreground" />
                      <Input
                        placeholder="Search subscriber phone or name..."
                        value={subSearch}
                        onChange={(e) => setSubSearch(e.target.value)}
                        className="h-8 pl-7 text-xs"
                      />
                    </div>
                    <Button variant="outline" size="sm" onClick={() => loadSubscribers(subSessionId)} className="h-8 text-xs">
                      <RefreshCw className="w-3 h-3" />
                    </Button>
                  </div>

                  <div className="border border-border/60 rounded-xl overflow-x-auto max-h-64">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                          <th className="py-2 px-3">Subscriber</th>
                          <th className="py-2 px-3">WhatsApp Phone</th>
                          <th className="py-2 px-3 text-center">Status</th>
                          <th className="py-2 px-3">Subscribed</th>
                          <th className="py-2 px-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40 font-sans">
                        {loadingSubs ? (
                          <tr>
                            <td colSpan={5} className="text-center py-6 text-muted-foreground">
                              <RefreshCw className="w-4 h-4 animate-spin mx-auto text-amber-500 mb-1" />
                              Loading subscribers...
                            </td>
                          </tr>
                        ) : subscribers.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="text-center py-6 text-muted-foreground">
                              No subscribers found. Add numbers above to build your job alert audience.
                            </td>
                          </tr>
                        ) : (
                          subscribers
                            .filter(
                              (s) =>
                                (s.name || "").toLowerCase().includes(subSearch.toLowerCase()) ||
                                s.phone_number.includes(subSearch)
                            )
                            .map((s) => {
                              const isActive = s.is_active === 1 || Boolean(s.is_active)
                              return (
                                <tr key={s.id} className="hover:bg-muted/30 transition-colors">
                                  <td className="py-2 px-3 font-medium text-foreground">
                                    <div className="flex items-center gap-2">
                                      <div className="w-6 h-6 rounded-full bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center justify-center font-bold text-[10px]">
                                        {(s.name || s.phone_number || "S").charAt(0).toUpperCase()}
                                      </div>
                                      <span className="truncate max-w-[140px]">{s.name || "Anonymous"}</span>
                                    </div>
                                  </td>
                                  <td className="py-2 px-3 font-mono text-emerald-400">
                                    <a
                                      href={`https://wa.me/${s.phone_number.replace(/[^0-9]/g, "")}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="hover:underline inline-flex items-center gap-1"
                                      title="Open WhatsApp chat"
                                    >
                                      +{s.phone_number}
                                      <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                                    </a>
                                  </td>
                                  <td className="py-2 px-3 text-center">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 ${
                                        isActive
                                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                                          : "bg-muted text-muted-foreground border-border/40"
                                      }`}
                                    >
                                      <span className={`w-1.5 h-1.5 rounded-full ${isActive ? "bg-emerald-400 animate-pulse" : "bg-muted-foreground/60"}`} />
                                      {isActive ? "Active" : "Stopped"}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 text-muted-foreground font-mono text-[11px] whitespace-nowrap">
                                    {s.subscribed_at ? new Date(s.subscribed_at).toLocaleDateString() : "-"}
                                  </td>
                                  <td className="py-2 px-3 text-right">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <button
                                        onClick={() => handleToggleSubscriber(s.id)}
                                        className={`p-1 rounded transition-colors cursor-pointer ${
                                          isActive
                                            ? "text-emerald-400 hover:bg-emerald-500/15"
                                            : "text-muted-foreground hover:text-foreground hover:bg-muted"
                                        }`}
                                        title={isActive ? "Deactivate Subscriber" : "Activate Subscriber"}
                                      >
                                        {isActive ? (
                                          <ToggleRight className="w-5 h-5 text-emerald-400" />
                                        ) : (
                                          <ToggleLeft className="w-5 h-5 text-muted-foreground" />
                                        )}
                                      </button>
                                      <button
                                        onClick={() => handleDeleteSubscriber(s.id)}
                                        className="p-1 rounded text-destructive/80 hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                                        title="Remove subscriber"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              )
                            })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Tab 2: Send Notice Form */}
              {subModalTab === "broadcast" && (
                <form onSubmit={handleSendNoticeBroadcast} className="space-y-3">
                  <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-foreground flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span>
                      <strong>Safe Anti-Ban Pacing:</strong> Notice messages will be dispatched to all {subscribers.length} active subscribers using variable greetings and randomized human delays.
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">Notice Title / Headline *</label>
                    <Input
                      required
                      placeholder="e.g. WB Police Constable Exam Date Announced"
                      value={bcastTitle}
                      onChange={(e) => setBcastTitle(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground">Category</label>
                    <select
                      value={bcastCategory}
                      onChange={(e) => setBcastCategory(e.target.value)}
                      className="w-full h-9 rounded-md border border-input bg-transparent px-3 text-xs shadow-sm focus:outline-none"
                    >
                      <option value="job">Job Alert</option>
                      <option value="exam">Exam & Admit Card</option>
                      <option value="scholarship">Scholarship & Grant</option>
                      <option value="scheme">Government Scheme</option>
                      <option value="university">University / NSOU Alert</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                      <span>Message Body (Optional)</span>
                      <span className="text-[10px] text-muted-foreground">Leave empty for Gemini AI auto-write</span>
                    </label>
                    <textarea
                      rows={5}
                      placeholder="Type custom details (Eligibility, Age limit, Last Date, Official Link)... or leave blank for Gemini AI auto-compose!"
                      value={bcastMessage}
                      onChange={(e) => setBcastMessage(e.target.value)}
                      className="w-full rounded-md border border-input bg-transparent p-3 text-xs font-mono shadow-sm focus:outline-none"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-2 border-t border-border/40">
                    <Button
                      size="sm"
                      type="submit"
                      disabled={broadcasting || subscribers.length === 0}
                      className="bg-amber-500 hover:bg-amber-600 text-black font-semibold gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {broadcasting ? "Broadcasting..." : "Send Safe Broadcast"}
                    </Button>
                  </div>
                </form>
              )}

              {/* Tab 3: Live Broadcast Monitor & Queue Tracker */}
              {subModalTab === "tracker" && (() => {
                const total = Number(broadcastStatus?.totalSubscribers || 0)
                const sent = Number(broadcastStatus?.sentCount || 0)
                const pending = Number(broadcastStatus?.pendingCount || 0)
                const skipped = Number(broadcastStatus?.skippedCount || 0)
                const failed = Number(broadcastStatus?.failedCount || 0)
                const processed = sent + skipped + failed
                const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0
                const isBroadcasting = broadcastStatus?.status === "IN_PROGRESS"
                const cur = broadcastStatus?.currentSubscriber

                const rawRecipients: any[] = broadcastStatus?.recipients || []
                const filteredRecipients = rawRecipients.filter((r) => {
                  if (bcastFilter === "sent") {
                    if (r.status !== "SENT") return false
                  } else if (bcastFilter === "pending") {
                    if (r.status !== "PENDING" && r.status !== "SENDING" && r.status !== "WAITING_DELAY") return false
                  }
                  if (bcastSearch.trim()) {
                    const q = bcastSearch.toLowerCase().trim()
                    const nameMatch = (r.name || "").toLowerCase().includes(q)
                    const phoneMatch = (r.phone_number || "").includes(q)
                    if (!nameMatch && !phoneMatch) return false
                  }
                  return true
                })

                if (!broadcastStatus) {
                  return (
                    <div className="text-center py-12 px-4 border border-dashed border-border/60 rounded-xl space-y-3">
                      <Radio className="w-12 h-12 mx-auto text-muted-foreground/30 stroke-1" />
                      <div>
                        <h4 className="font-bold text-foreground text-sm">No Broadcast Data For This Session</h4>
                        <p className="text-xs text-muted-foreground max-w-md mx-auto mt-1">
                          When you send a notice or when Knowledge Base auto-alerts trigger, real-time subscriber delivery progress and sent/pending status will appear here.
                        </p>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSubModalTab("broadcast")}
                        className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10 text-xs gap-1.5 font-medium"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Send a New Notice
                      </Button>
                    </div>
                  )
                }

                return (
                  <div className="space-y-4">
                    {/* Notice Info & Status Card */}
                    <div className="p-3.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.03] space-y-3 shadow-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="bg-amber-500 text-black font-bold text-[10px] uppercase px-1.5 py-0.5 rounded">
                              {(broadcastStatus.category || "JOB").toUpperCase()}
                            </span>
                            <span className="bg-secondary text-secondary-foreground text-[10px] font-medium capitalize px-1.5 py-0.5 rounded">
                              {(broadcastStatus.source || "Manual").replace("_", " ")}
                            </span>
                            {broadcastStatus.startedAt && (
                              <span className="text-[11px] text-muted-foreground font-mono">
                                Started: {new Date(broadcastStatus.startedAt).toLocaleTimeString()}
                              </span>
                            )}
                          </div>
                          <h4 className="font-bold text-sm text-foreground truncate" title={broadcastStatus.jobTitle}>
                            {broadcastStatus.jobTitle || "Notice Title"}
                          </h4>
                        </div>

                        <Badge
                          variant="outline"
                          className={`px-2.5 py-1 text-xs shrink-0 font-semibold flex items-center gap-1.5 ${
                            isBroadcasting
                              ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/30 animate-pulse"
                              : "bg-sky-500/15 text-sky-400 border-sky-500/30"
                          }`}
                        >
                          {isBroadcasting ? (
                            <>
                              <RefreshCw className="w-3 h-3 animate-spin text-emerald-500" />
                              Broadcasting
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-3 h-3 text-sky-400" />
                              Finished
                            </>
                          )}
                        </Badge>
                      </div>

                      {/* Dynamic Progress Bar */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">
                            <strong className="text-foreground font-bold">{sent} / {total}</strong> Subscribers Processed
                          </span>
                          <span className="font-bold text-amber-500 font-mono">{pct}%</span>
                        </div>
                        <div className="w-full h-2.5 bg-muted/60 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-amber-500 to-amber-400 rounded-full transition-all duration-500 ease-out"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      {/* 4 Stat Boxes */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                        <div className="p-2.5 rounded-lg bg-card/80 border border-border/40">
                          <div className="text-emerald-500 font-bold text-lg font-mono leading-none">{sent}</div>
                          <div className="text-[11px] text-muted-foreground mt-1 flex items-center justify-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-500 shrink-0" />
                            <span>Delivered</span>
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-card/80 border border-border/40">
                          <div className="text-amber-500 font-bold text-lg font-mono leading-none">{pending}</div>
                          <div className="text-[11px] text-muted-foreground mt-1 flex items-center justify-center gap-1">
                            <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                            <span>Pending Queue</span>
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-card/80 border border-border/40">
                          <div className="text-muted-foreground font-bold text-lg font-mono leading-none">{skipped}</div>
                          <div className="text-[11px] text-muted-foreground mt-1 flex items-center justify-center gap-1">
                            <Forward className="w-3 h-3 text-muted-foreground shrink-0" />
                            <span>Skipped</span>
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-card/80 border border-border/40">
                          <div className="text-cyan-400 font-bold text-lg font-mono leading-none">
                            {isBroadcasting ? formatEta(broadcastStatus.etaSeconds) : "Complete"}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-1 flex items-center justify-center gap-1">
                            <Timer className="w-3 h-3 text-cyan-400 shrink-0" />
                            <span>Est. Remaining</span>
                          </div>
                        </div>
                      </div>

                      {/* Currently Processing Banner / Ticker */}
                      <div className="p-2.5 px-3 rounded-lg border border-amber-500/20 bg-background/60 flex items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2 truncate min-w-0">
                          <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping shrink-0" />
                          <span className="font-medium text-foreground truncate">
                            {isBroadcasting && cur
                              ? cur.status === "WAITING_DELAY"
                                ? `Safe delay pacing before dispatching to subscriber #${cur.index || 1} (${cur.phone})...`
                                : `Sending to ${cur.name ? `${cur.name} (${cur.phone})` : cur.phone} [#${cur.index || 1}/${total}]...`
                              : broadcastStatus.status === "COMPLETED"
                              ? `All ${total} subscribers processed (${sent} delivered, ${skipped} skipped, ${failed} failed)`
                              : "Preparing subscriber queue..."}
                          </span>
                        </div>
                        <Badge
                          variant="outline"
                          className="bg-amber-500/10 text-amber-500 border-amber-500/30 text-[10px] shrink-0 font-medium flex items-center gap-1"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          {isBroadcasting && cur
                            ? cur.status === "WAITING_DELAY"
                              ? `${broadcastStatus.nextDelaySeconds || 12}s Anti-Ban Pacing`
                              : "Dispatching"
                            : broadcastStatus.status === "COMPLETED"
                            ? "Completed"
                            : "Safe Anti-Ban"}
                        </Badge>
                      </div>
                    </div>

                    {/* Filter Pills Bar (Segmented Group) */}
                    <div className="flex items-center gap-1 p-1 rounded-lg bg-muted/40 border border-border/40">
                      <button
                        type="button"
                        onClick={() => setBcastFilter("sent")}
                        className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                          bcastFilter === "sent"
                            ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 shadow-sm font-bold"
                            : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                        }`}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Sent</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                            bcastFilter === "sent" ? "bg-emerald-500/30 text-emerald-300" : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {sent}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setBcastFilter("pending")}
                        className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                          bcastFilter === "pending"
                            ? "bg-amber-500/20 text-amber-400 border border-amber-500/40 shadow-sm font-bold"
                            : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                        }`}
                      >
                        <Clock className="w-3.5 h-3.5 text-amber-500" />
                        <span>Pending</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                            bcastFilter === "pending" ? "bg-amber-500/30 text-amber-300" : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {pending}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setBcastFilter("all")}
                        className={`flex-1 py-1.5 px-3 rounded-md text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                          bcastFilter === "all"
                            ? "bg-card text-foreground border border-border shadow-sm font-bold"
                            : "text-muted-foreground hover:text-foreground hover:bg-muted/60"
                        }`}
                      >
                        <ListFilter className="w-3.5 h-3.5" />
                        <span>All</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                            bcastFilter === "all" ? "bg-muted-foreground/20 text-foreground" : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {total}
                        </span>
                      </button>
                    </div>

                    {/* Search & Refresh Bar */}
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
                        <Input
                          placeholder="Filter recipient phone or name..."
                          value={bcastSearch}
                          onChange={(e) => setBcastSearch(e.target.value)}
                          className="h-8 pl-8 text-xs bg-background/50 border-border/60"
                        />
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => pollBroadcastStatus(subSessionId)}
                        className="h-8 px-2.5 text-xs border-border/60 hover:bg-muted"
                        title="Refresh status"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </Button>
                    </div>

                    {/* Recipient Stream Table */}
                    <div className="border border-border/60 rounded-xl overflow-hidden shadow-sm">
                      <div className="max-h-[290px] overflow-y-auto overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse min-w-[500px]">
                          <thead className="sticky top-0 bg-muted/90 backdrop-blur-sm z-10 text-muted-foreground border-b border-border/60">
                            <tr>
                              <th className="py-2.5 px-3 w-10 font-semibold">#</th>
                              <th className="py-2.5 px-3 font-semibold">SUBSCRIBER</th>
                              <th className="py-2.5 px-3 font-semibold">WHATSAPP PHONE</th>
                              <th className="py-2.5 px-3 font-semibold">STATUS</th>
                              <th className="py-2.5 px-3 text-right font-semibold">DELIVERY DETAILS</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border/30 font-sans">
                            {filteredRecipients.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="text-center py-8 text-muted-foreground">
                                  <CheckCircle2 className="w-6 h-6 mx-auto mb-1.5 text-emerald-500/60" />
                                  {bcastFilter === "sent"
                                    ? "No subscribers have been sent to yet. Messages are being dispatched with Anti-Ban delay."
                                    : bcastFilter === "pending"
                                    ? "All subscribers processed! No pending recipients in queue."
                                    : "No recipients match your filter."}
                                </td>
                              </tr>
                            ) : (
                              filteredRecipients.map((r, idx) => {
                                const phone = r.phone_number || ""
                                const cleanPhone = phone.replace(/[^0-9]/g, "")
                                const initial = (r.name || phone || "S").charAt(0).toUpperCase()
                                const isSent = r.status === "SENT"
                                const isSending = r.status === "SENDING" || r.status === "WAITING_DELAY"

                                return (
                                  <tr
                                    key={r.id || idx}
                                    className={`hover:bg-muted/30 transition-colors ${
                                      isSending ? "bg-amber-500/5" : ""
                                    }`}
                                  >
                                    <td className="py-2.5 px-3 text-muted-foreground font-mono text-[11px]">
                                      {r.index || idx + 1}
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <div className="flex items-center gap-2">
                                        <div
                                          className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 border ${
                                            isSent
                                              ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                                              : "bg-amber-500/15 text-amber-400 border-amber-500/30"
                                          }`}
                                        >
                                          {initial}
                                        </div>
                                        <span className="font-medium text-foreground truncate max-w-[140px]">
                                          {r.name || <span className="text-muted-foreground italic">Subscriber</span>}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-3">
                                      <a
                                        href={`https://wa.me/${cleanPhone}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-mono text-emerald-500 hover:text-emerald-400 inline-flex items-center gap-1 font-semibold"
                                        title="Open chat in WhatsApp"
                                      >
                                        <Phone className="w-3 h-3 text-emerald-500" />
                                        {phone}
                                      </a>
                                    </td>
                                    <td className="py-2.5 px-3">
                                      {r.status === "SENT" ? (
                                        <Badge
                                          variant="outline"
                                          className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30 gap-1 text-[10px] font-semibold py-0.5 px-2"
                                        >
                                          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                                          Delivered
                                        </Badge>
                                      ) : isSending ? (
                                        <Badge
                                          variant="outline"
                                          className="bg-amber-500/15 text-amber-400 border-amber-500/30 gap-1 text-[10px] font-semibold py-0.5 px-2"
                                        >
                                          <RefreshCw className="w-3 h-3 animate-spin text-amber-500" />
                                          Dispatching...
                                        </Badge>
                                      ) : r.status === "SKIPPED" ? (
                                        <Badge
                                          variant="outline"
                                          className="bg-muted text-muted-foreground border-border/40 gap-1 text-[10px] font-semibold py-0.5 px-2"
                                        >
                                          <Forward className="w-3 h-3" />
                                          Skipped
                                        </Badge>
                                      ) : r.status === "FAILED" ? (
                                        <Badge
                                          variant="outline"
                                          className="bg-destructive/15 text-destructive border-destructive/30 gap-1 text-[10px] font-semibold py-0.5 px-2"
                                        >
                                          <AlertCircle className="w-3 h-3" />
                                          Failed
                                        </Badge>
                                      ) : (
                                        <Badge
                                          variant="outline"
                                          className="bg-muted/40 text-muted-foreground border-border/40 gap-1 text-[10px] font-semibold py-0.5 px-2"
                                        >
                                          <Clock className="w-3 h-3" />
                                          In Queue
                                        </Badge>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-right">
                                      {r.status === "SENT" ? (
                                        <span className="text-emerald-500 font-mono text-[11px] font-semibold inline-flex items-center gap-1">
                                          <Clock className="w-3 h-3" />
                                          {r.sentAt ? new Date(r.sentAt).toLocaleTimeString() : "Delivered"}
                                        </span>
                                      ) : isSending ? (
                                        <span className="text-amber-400 font-mono text-[11px] font-semibold inline-flex items-center gap-1">
                                          <RefreshCw className="w-3 h-3 animate-spin" />
                                          In Progress
                                        </span>
                                      ) : r.status === "SKIPPED" ? (
                                        <span className="text-muted-foreground text-[11px] truncate max-w-[140px] inline-block" title={r.error || ""}>
                                          {r.error || "Already received"}
                                        </span>
                                      ) : r.status === "FAILED" ? (
                                        <span className="text-destructive text-[11px] truncate max-w-[140px] inline-block" title={r.error || ""}>
                                          {r.error || "Error"}
                                        </span>
                                      ) : (
                                        <span className="text-muted-foreground text-[11px]">
                                          Awaiting Anti-Ban turn
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                )
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )
              })()}
            </CardContent>
          </Card>
        </div>
      )}

      {/* 6. DP Fullscreen Lightbox Modal */}
      {lightboxImg && (
        <div
          onClick={() => setLightboxImg(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 cursor-pointer"
        >
          <div className="max-w-md text-center space-y-2">
            <img
              src={lightboxImg}
              alt={lightboxTitle}
              className="max-h-[80vh] rounded-2xl shadow-2xl mx-auto object-contain border border-white/10"
            />
            <p className="text-xs font-bold text-white/80">{lightboxTitle}</p>
          </div>
        </div>
      )}
    </div>
  )
}
