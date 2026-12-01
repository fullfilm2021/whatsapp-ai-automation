import { useState, useEffect } from "react"
import {
  Send,
  Smartphone,
  FileText,
  CheckCircle2,
  Clock,
  RefreshCw,
  Image as ImageIcon,
  Mic,
  Vote,
  MapPin,
  Smile,
  AlertCircle,
  Plus,
  Trash2,
  Upload,
  Copy,
  ExternalLink,
  ShieldCheck,
  Sparkles,
  Phone,
  CheckCheck,
  Layers,
  FileCheck,
  Heart,
  ThumbsUp,
  Flame
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { getAuthUser } from "@/lib/auth"

interface SessionItem {
  id?: string
  sessionId?: string
  session_id?: string
  name?: string
  sessionName?: string
  status?: string
  phone_number?: string
  phoneNumber?: string
}

interface MessageHistoryItem {
  id: string
  messageId?: string
  to: string
  type: string
  content: string
  timestamp: string
  status: "success" | "failed"
  error?: string
}

export function Messages() {
  const [sessions, setSessions] = useState<SessionItem[]>([])
  const [activeSession, setActiveSession] = useState("")
  const [loadingSessions, setLoadingSessions] = useState(false)

  // Recipient & Mode
  const [countryCode, setCountryCode] = useState("91")
  const [phoneRaw, setPhoneRaw] = useState("")
  const [messageType, setMessageType] = useState<"text" | "media" | "audio" | "poll" | "location" | "reaction">("text")

  // Text Mode State
  const [messageText, setMessageText] = useState("")

  // Media Mode State
  const [mediaType, setMediaType] = useState<"image" | "video" | "document">("image")
  const [mediaUrl, setMediaUrl] = useState("")
  const [mediaFile, setMediaFile] = useState<File | null>(null)
  const [mediaCaption, setMediaCaption] = useState("")

  // Audio Mode State
  const [audioUrl, setAudioUrl] = useState("")
  const [audioFile, setAudioFile] = useState<File | null>(null)
  const [isPtt, setIsPtt] = useState(true)

  // Poll Mode State
  const [pollTitle, setPollTitle] = useState("")
  const [pollOptions, setPollOptions] = useState<string[]>(["Option 1", "Option 2"])
  const [selectableCount, setSelectableCount] = useState(1)

  // Location Mode State
  const [locLat, setLocLat] = useState("22.5726")
  const [locLng, setLocLng] = useState("88.3639")
  const [locName, setLocName] = useState("Kolkata Headquarters")
  const [locAddress, setLocAddress] = useState("Kolkata, West Bengal, India")

  // Reaction Mode State
  const [targetMsgId, setTargetMsgId] = useState("")
  const [reactionEmoji, setReactionEmoji] = useState("\u2764\uFE0F")
  const [reactionFromMe, setReactionFromMe] = useState(false)

  // Execution states
  const [loading, setLoading] = useState(false)
  const [sendResult, setSendResult] = useState<{ success: boolean; message: string } | null>(null)
  const [history, setHistory] = useState<MessageHistoryItem[]>([])
  const [templates, setTemplates] = useState<any[]>([])

  // Load Sessions
  const fetchSessions = async () => {
    setLoadingSessions(true)
    try {
      const res = await api.get("/sessions")
      const list: SessionItem[] =
        res.data?.data ||
        res.data?.sessions ||
        (Array.isArray(res.data) ? res.data : [])
      setSessions(list)
      if (list.length > 0) {
        const isCurrentValid = list.some(
          (s) => (s.sessionId || s.session_id || s.id) === activeSession
        )
        if (!activeSession || !isCurrentValid) {
          const online =
            list.find((s: SessionItem) => {
              const st = String(s.status || "").toUpperCase()
              return st === "CONNECTED" || st === "ONLINE" || st === "OPEN" || st === "READY"
            }) || list[0]
          setActiveSession(online.sessionId || online.session_id || online.id || "")
        }
      }
    } catch (e) {
      console.error("Failed to load sessions", e)
    } finally {
      setLoadingSessions(false)
    }
  }

  // Load Quick Templates
  const fetchTemplates = async () => {
    try {
      const res = await api.get("/templates")
      const tList = res.data?.templates || res.data || []
      setTemplates(tList)
    } catch (e) {}
  }

  const getHistoryStorageKey = (sessionId?: string) => {
    const authUser = getAuthUser()
    const userScope = authUser?.id || authUser?.username || "anon"
    return sessionId ? `v2_msg_history_${userScope}_${sessionId}` : `v2_msg_history_${userScope}`
  }

  useEffect(() => {
    fetchSessions()
    fetchTemplates()
  }, [])

  useEffect(() => {
    const savedHist = localStorage.getItem(getHistoryStorageKey(activeSession))
    if (savedHist) {
      try {
        setHistory(JSON.parse(savedHist))
        return
      } catch (e) {}
    }
    setHistory([])
  }, [activeSession])

  // Auto clean and format phone number
  const fullRecipient = () => {
    let clean = phoneRaw.replace(/[^0-9]/g, "")
    if (clean.startsWith("0")) clean = clean.substring(1)
    if (clean.length === 10 && countryCode) {
      return `${countryCode}${clean}`
    }
    return clean
  }

  // Poll option helpers
  const handleAddPollOption = () => {
    if (pollOptions.length < 12) {
      setPollOptions([...pollOptions, `Option ${pollOptions.length + 1}`])
    }
  }

  const handleUpdatePollOption = (idx: number, val: string) => {
    const updated = [...pollOptions]
    updated[idx] = val
    setPollOptions(updated)
  }

  const handleRemovePollOption = (idx: number) => {
    if (pollOptions.length > 2) {
      setPollOptions(pollOptions.filter((_, i) => i !== idx))
    }
  }

  // Template insertion
  const applyTemplate = (content: string) => {
    setMessageText(content)
  }

  // Spintax Tag helper
  const insertSpintax = (spintax: string) => {
    setMessageText((prev) => prev + spintax)
  }

  // Main submit handler
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    const to = fullRecipient()
    if (!to) {
      setSendResult({ success: false, message: "Please enter a valid recipient phone number." })
      return
    }
    if (!activeSession) {
      setSendResult({ success: false, message: "Please select an active WhatsApp session." })
      return
    }

    setLoading(true)
    setSendResult(null)

    try {
      let endpoint = ""
      let res: any = null

      if (messageType === "text") {
        if (!messageText.trim()) throw new Error("Message text cannot be blank.")
        endpoint = "/messages/send-text"
        res = await api.post(endpoint, {
          sessionId: activeSession,
          to,
          text: messageText.trim()
        })
      } else if (messageType === "media") {
        endpoint = "/messages/send-media"
        if (mediaFile) {
          const form = new FormData()
          form.append("sessionId", activeSession)
          form.append("to", to)
          form.append("type", mediaType)
          form.append("caption", mediaCaption.trim())
          form.append("media", mediaFile)
          res = await api.postForm(endpoint, form)
        } else if (mediaUrl.trim()) {
          res = await api.post(endpoint, {
            sessionId: activeSession,
            to,
            type: mediaType,
            mediaUrl: mediaUrl.trim(),
            caption: mediaCaption.trim()
          })
        } else {
          throw new Error("Please provide a media file or URL.")
        }
      } else if (messageType === "audio") {
        endpoint = "/messages/send-audio"
        if (audioFile) {
          const form = new FormData()
          form.append("sessionId", activeSession)
          form.append("to", to)
          form.append("ptt", isPtt ? "true" : "false")
          form.append("audio", audioFile)
          res = await api.postForm(endpoint, form)
        } else if (audioUrl.trim()) {
          res = await api.post(endpoint, {
            sessionId: activeSession,
            to,
            audioUrl: audioUrl.trim(),
            ptt: isPtt
          })
        } else {
          throw new Error("Please provide an audio file or voice URL.")
        }
      } else if (messageType === "poll") {
        if (!pollTitle.trim()) throw new Error("Poll title is required.")
        const cleanOpts = pollOptions.filter((o) => o.trim())
        if (cleanOpts.length < 2) throw new Error("At least 2 options are required for a poll.")
        endpoint = "/messages/send-poll"
        res = await api.post(endpoint, {
          sessionId: activeSession,
          to,
          title: pollTitle.trim(),
          options: cleanOpts,
          selectableCount: Number(selectableCount) || 1
        })
      } else if (messageType === "location") {
        endpoint = "/messages/send-location"
        res = await api.post(endpoint, {
          sessionId: activeSession,
          to,
          latitude: parseFloat(locLat),
          longitude: parseFloat(locLng),
          name: locName.trim(),
          address: locAddress.trim()
        })
      } else if (messageType === "reaction") {
        if (!targetMsgId.trim()) throw new Error("Target Message ID is required.")
        endpoint = "/messages/send-reaction"
        res = await api.post(endpoint, {
          sessionId: activeSession,
          to,
          messageId: targetMsgId.trim(),
          emoji: reactionEmoji,
          fromMe: reactionFromMe
        })
      }

      const msgSuccess = res?.message || "WhatsApp message dispatched successfully!"
      setSendResult({ success: true, message: msgSuccess })

      // Add to local history
      const newHistItem: MessageHistoryItem = {
        id: Math.random().toString(36).substring(7),
        messageId: res?.data?.messageId || undefined,
        to,
        type: messageType.toUpperCase(),
        content: messageType === "text" ? messageText : messageType === "media" ? (mediaCaption || mediaType) : messageType,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        status: "success"
      }
      const updatedHist = [newHistItem, ...history.slice(0, 19)]
      setHistory(updatedHist)
      localStorage.setItem(getHistoryStorageKey(activeSession), JSON.stringify(updatedHist))

      // Reset specific inputs
      if (messageType === "text") setMessageText("")
      if (messageType === "media") {
        setMediaCaption("")
        setMediaFile(null)
      }
    } catch (err: any) {
      setSendResult({ success: false, message: err.message || "Failed to dispatch message." })
    } finally {
      setLoading(false)
    }
  }

  const selectedSession = sessions.find(
    (s) => (s.sessionId || s.session_id || s.id) === activeSession
  )
  const sessionStatusStr = String(selectedSession?.status || "").toUpperCase()
  const isSessionOnline =
    sessionStatusStr === "CONNECTED" ||
    sessionStatusStr === "ONLINE" ||
    sessionStatusStr === "OPEN" ||
    sessionStatusStr === "READY" ||
    sessionStatusStr === "AUTHENTICATED"

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Banner Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
              <Send className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
                Single Message Dispatcher
              </h1>
              <p className="text-xs text-muted-foreground mt-0.5">
                Priority direct WhatsApp delivery for Text, Rich Media, Voice Audio, Interactive Polls & Location Pins.
              </p>
            </div>
          </div>
        </div>

        {/* Active Session Card Selector */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-card border border-border/60 shadow-sm">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isSessionOnline ? "bg-emerald-500 shadow-[0_0_8px_#25d366]" : "bg-destructive/80"
              }`}
            />
            <div className="flex flex-col text-left">
              <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">
                Active Session
              </span>
              <select
                value={activeSession}
                onChange={(e) => setActiveSession(e.target.value)}
                className="bg-transparent text-xs font-semibold text-foreground focus:outline-none cursor-pointer pr-4"
              >
                {sessions.length === 0 ? (
                  <option value="">No sessions found</option>
                ) : (
                  sessions.map((s) => {
                    const sid = s.sessionId || s.session_id || s.id || ""
                    const sname =
                      s.phoneNumber ||
                      s.phone_number ||
                      s.sessionName ||
                      s.name ||
                      sid
                    const st = String(s.status || "").toUpperCase()
                    const online =
                      st === "CONNECTED" ||
                      st === "ONLINE" ||
                      st === "OPEN" ||
                      st === "READY" ||
                      st === "AUTHENTICATED"
                    return (
                      <option key={sid} value={sid} className="bg-card text-foreground">
                        {online ? "●" : "○"} {s.phone_number ? `+${s.phone_number.replace("+", "")}` : sname} ({online ? "Online" : "Offline"})
                      </option>
                    )
                  })
                )}
              </select>
            </div>
            <button
              onClick={fetchSessions}
              disabled={loadingSessions}
              className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
              title="Refresh sessions"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingSessions ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Side: Interactive Message Composer (7 cols) */}
        <div className="xl:col-span-7 space-y-6">
          <Card className="border-border/60 shadow-md">
            <CardHeader className="p-4 sm:p-5 border-b border-border/40 pb-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-emerald-500" />
                  Message Composer
                </CardTitle>

                {/* Message Type Tabs */}
                <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-xl border border-border/40 overflow-x-auto max-w-full">
                  {[
                    { id: "text", label: "Text", icon: FileText },
                    { id: "media", label: "Media", icon: ImageIcon },
                    { id: "audio", label: "Voice", icon: Mic },
                    { id: "poll", label: "Poll", icon: Vote },
                    { id: "location", label: "Location", icon: MapPin },
                    { id: "reaction", label: "Reaction", icon: Smile }
                  ].map((tab) => {
                    const Icon = tab.icon
                    const isActive = messageType === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setMessageType(tab.id as any)}
                        className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-all ${
                          isActive
                            ? "bg-emerald-500 text-white shadow-sm"
                            : "text-muted-foreground hover:text-foreground hover:bg-background/40"
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{tab.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-4 sm:p-6">
              <form onSubmit={handleSendMessage} className="space-y-5">
                {/* Recipient Input with Country Code Selector */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span>Recipient WhatsApp Number</span>
                    <span className="text-[11px] text-muted-foreground">Format: Country code + Number</span>
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      className="h-10 px-2.5 text-xs font-mono font-semibold bg-background border border-border/60 rounded-xl focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    >
                      <option value="91">+91 (India)</option>
                      <option value="880">+880 (Bangladesh)</option>
                      <option value="1">+1 (USA)</option>
                      <option value="44">+44 (UK)</option>
                      <option value="971">+971 (UAE)</option>
                      <option value="">Manual</option>
                    </select>
                    <div className="relative flex-1">
                      <Input
                        type="tel"
                        placeholder="e.g. 9876543210 (without leading zero or +)"
                        value={phoneRaw}
                        onChange={(e) => setPhoneRaw(e.target.value)}
                        className="h-10 text-xs font-mono pl-3"
                        required
                      />
                    </div>
                  </div>
                  {phoneRaw && (
                    <div className="text-[11px] font-mono text-emerald-500/90 flex items-center gap-1 mt-1">
                      <CheckCircle2 className="w-3 h-3" />
                      Target JID: {fullRecipient()}@s.whatsapp.net
                    </div>
                  )}
                </div>

                {/* 1. TEXT MODE COMPOSER */}
                {messageType === "text" && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-foreground">Message Body</label>
                      <span className="text-[11px] font-mono text-muted-foreground">
                        {messageText.length} chars | ~{Math.ceil(messageText.length / 160) || 1} segment(s)
                      </span>
                    </div>

                    {/* Spintax Quick Tag Pills */}
                    <div className="flex flex-wrap items-center gap-1.5 py-1">
                      <span className="text-[10px] uppercase font-bold text-muted-foreground mr-1">Insert:</span>
                      {[
                        { label: "{Hi|Hello|Namaste}", code: "{Hi|Hello|Namaste} " },
                        { label: "{Dear|Respected}", code: "{Dear|Respected} " },
                        { label: "{{name}}", code: "{{name}} " },
                        { label: "{{phone}}", code: "{{phone}} " }
                      ].map((tag, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => insertSpintax(tag.code)}
                          className="text-[11px] px-2 py-0.5 rounded-md bg-muted/60 hover:bg-emerald-500/10 hover:text-emerald-500 border border-border/50 transition-colors font-mono"
                        >
                          {tag.label}
                        </button>
                      ))}

                      {/* Quick Templates Dropdown */}
                      {templates.length > 0 && (
                        <select
                          onChange={(e) => {
                            if (e.target.value) applyTemplate(e.target.value)
                          }}
                          className="text-[11px] px-2 py-0.5 rounded-md bg-muted/60 border border-border/50 text-foreground cursor-pointer focus:outline-none"
                          defaultValue=""
                        >
                          <option value="" disabled>
                            Load Template...
                          </option>
                          {templates.map((t: any) => (
                            <option key={t.id || t.title} value={t.content || t.body}>
                              {t.title || t.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <textarea
                      rows={5}
                      value={messageText}
                      onChange={(e) => setMessageText(e.target.value)}
                      placeholder="Type your WhatsApp message here. Use *bold*, _italics_, ~strikethrough~, or ```code```..."
                      className="w-full text-xs rounded-xl border border-border/60 bg-background/50 p-3.5 text-foreground placeholder:text-muted-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500 leading-relaxed font-sans"
                      required
                    />

                    {/* Formatting Helpers */}
                    <div className="flex items-center gap-1.5 text-xs overflow-x-auto pb-1">
                      {[
                        { label: "Bold", text: "*bold*" },
                        { label: "Italic", text: "_italic_" },
                        { label: "Strike", text: "~strike~" },
                        { label: "Code", text: "```code```" },
                        { label: "Bullet", text: "• " }
                      ].map((item) => (
                        <button
                          key={item.label}
                          type="button"
                          onClick={() => setMessageText((p) => p + item.text)}
                          className="px-2 py-0.5 rounded text-[11px] font-mono bg-muted hover:bg-muted/80 text-muted-foreground transition-colors cursor-pointer"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 2. MEDIA MODE COMPOSER */}
                {messageType === "media" && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: "image", label: "Image (JPG/PNG)" },
                        { id: "video", label: "Video (MP4)" },
                        { id: "document", label: "Document (PDF/DOC)" }
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => {
                            setMediaType(m.id as any)
                            setMediaFile(null)
                          }}
                          className={`py-1.5 text-xs font-semibold rounded-lg border text-center transition-all ${
                            mediaType === m.id
                              ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/40"
                              : "border-border/50 text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {/* File Dropzone or Direct URL */}
                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-foreground">Media Source</label>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <label className="flex-1 flex flex-col items-center justify-center border-2 border-dashed border-border/70 hover:border-emerald-500/50 rounded-xl p-4 cursor-pointer bg-muted/20 hover:bg-muted/40 transition-colors text-center">
                          <Upload className="w-5 h-5 text-muted-foreground mb-1" />
                          <span className="text-xs font-semibold text-foreground">
                            {mediaFile ? mediaFile.name : "Click to select file from device"}
                          </span>
                          <span className="text-[10px] text-muted-foreground">
                            {mediaFile ? `${(mediaFile.size / 1024 / 1024).toFixed(2)} MB` : "Max 16MB for instant sending"}
                          </span>
                          <input
                            type="file"
                            accept={
                              mediaType === "image"
                                ? "image/*,.jpg,.jpeg,.png,.webp,.gif"
                                : mediaType === "video"
                                ? "video/*,.mp4,.mov,.mkv,.avi,.webm"
                                : ".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.ppt,.pptx,.zip,.rar,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/plain,text/csv,application/zip"
                            }
                            className="hidden"
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                setMediaFile(e.target.files[0])
                                setMediaUrl("")
                              }
                            }}
                          />
                        </label>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="h-px bg-border/50 flex-1" />
                        <span className="text-[10px] uppercase font-bold text-muted-foreground">OR URL</span>
                        <div className="h-px bg-border/50 flex-1" />
                      </div>

                      <Input
                        placeholder="https://example.com/file.jpg"
                        value={mediaUrl}
                        onChange={(e) => {
                          setMediaUrl(e.target.value)
                          if (e.target.value) setMediaFile(null)
                        }}
                        className="h-9 text-xs font-mono"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-foreground">Media Caption (Optional)</label>
                      <textarea
                        rows={2}
                        value={mediaCaption}
                        onChange={(e) => setMediaCaption(e.target.value)}
                        placeholder="Type a caption to appear with your media..."
                        className="w-full text-xs rounded-xl border border-border/60 bg-background/50 p-2.5 text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                )}

                {/* 3. AUDIO / VOICE NOTE COMPOSER */}
                {messageType === "audio" && (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-foreground flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Mic className="w-4 h-4 text-emerald-500" />
                        <div>
                          <span className="font-semibold block">Push-to-Talk (PTT) Waveform Voice Note</span>
                          <span className="text-[11px] text-muted-foreground">
                            When enabled, shows as a recorded green mic voice note instead of audio attachment.
                          </span>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={isPtt}
                        onChange={(e) => setIsPtt(e.target.checked)}
                        className="w-4 h-4 accent-emerald-500 cursor-pointer"
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-foreground">Audio / Voice File</label>
                      <label className="flex flex-col items-center justify-center border-2 border-dashed border-border/70 hover:border-emerald-500/50 rounded-xl p-4 cursor-pointer bg-muted/20 hover:bg-muted/40 transition-colors text-center">
                        <Upload className="w-5 h-5 text-muted-foreground mb-1" />
                        <span className="text-xs font-semibold text-foreground">
                          {audioFile ? audioFile.name : "Select MP3, OGG, or M4A Voice File"}
                        </span>
                        <input
                          type="file"
                          accept="audio/*,.mp3,.ogg,.wav,.m4a,.aac,.opus"
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files && e.target.files[0]) {
                              setAudioFile(e.target.files[0])
                              setAudioUrl("")
                            }
                          }}
                        />
                      </label>

                      <div className="flex items-center gap-2">
                        <div className="h-px bg-border/50 flex-1" />
                        <span className="text-[10px] uppercase font-bold text-muted-foreground">OR AUDIO URL</span>
                        <div className="h-px bg-border/50 flex-1" />
                      </div>

                      <Input
                        placeholder="https://example.com/voice-note.mp3"
                        value={audioUrl}
                        onChange={(e) => {
                          setAudioUrl(e.target.value)
                          if (e.target.value) setAudioFile(null)
                        }}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </div>
                )}

                {/* 4. POLL COMPOSER */}
                {messageType === "poll" && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-foreground">Poll Question / Title</label>
                      <Input
                        placeholder="e.g. Which course are you interested in?"
                        value={pollTitle}
                        onChange={(e) => setPollTitle(e.target.value)}
                        className="h-9 text-xs"
                        required
                      />
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-foreground">Poll Options (2 to 12)</label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleAddPollOption}
                          disabled={pollOptions.length >= 12}
                          className="h-7 text-xs gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Option
                        </Button>
                      </div>

                      {pollOptions.map((opt, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <span className="w-5 text-[11px] font-mono font-bold text-muted-foreground text-center">
                            {idx + 1}.
                          </span>
                          <Input
                            value={opt}
                            onChange={(e) => handleUpdatePollOption(idx, e.target.value)}
                            placeholder={`Option ${idx + 1}`}
                            className="h-8 text-xs flex-1"
                            required
                          />
                          {pollOptions.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleRemovePollOption(idx)}
                              className="p-1 text-muted-foreground hover:text-destructive transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-xl bg-muted/40 border border-border/40 text-xs">
                      <div>
                        <span className="font-semibold block text-foreground">Allow Multiple Answers</span>
                        <span className="text-[11px] text-muted-foreground">Allow customers to choose more than one option</span>
                      </div>
                      <select
                        value={selectableCount}
                        onChange={(e) => setSelectableCount(Number(e.target.value))}
                        className="h-8 px-2 rounded-lg bg-background border border-border/60 text-xs font-semibold"
                      >
                        <option value={1}>Single Choice (1)</option>
                        <option value={pollOptions.length}>Multiple Choices ({pollOptions.length})</option>
                      </select>
                    </div>
                  </div>
                )}

                {/* 5. LOCATION COMPOSER */}
                {messageType === "location" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">Latitude</label>
                        <Input
                          value={locLat}
                          onChange={(e) => setLocLat(e.target.value)}
                          className="h-9 text-xs font-mono"
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-foreground">Longitude</label>
                        <Input
                          value={locLng}
                          onChange={(e) => setLocLng(e.target.value)}
                          className="h-9 text-xs font-mono"
                          required
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-foreground">Location Name / Place Title</label>
                      <Input
                        value={locName}
                        onChange={(e) => setLocName(e.target.value)}
                        placeholder="e.g. My Computer Academy & Cyber Cafe"
                        className="h-9 text-xs"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-foreground">Physical Address</label>
                      <Input
                        value={locAddress}
                        onChange={(e) => setLocAddress(e.target.value)}
                        placeholder="e.g. Station Road, Kolkata, WB"
                        className="h-9 text-xs"
                      />
                    </div>
                  </div>
                )}

                {/* 6. REACTION COMPOSER */}
                {messageType === "reaction" && (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-foreground">Target WhatsApp Message ID</label>
                      <Input
                        value={targetMsgId}
                        onChange={(e) => setTargetMsgId(e.target.value)}
                        placeholder="e.g. 3EB0XXXXX..."
                        className="h-9 text-xs font-mono"
                        required
                      />
                    </div>

                    <label className="flex items-center justify-between p-2.5 rounded-xl bg-muted/40 border border-border/40 cursor-pointer">
                      <span className="text-xs font-medium text-foreground">
                        Target is my own sent message (fromMe)
                      </span>
                      <input
                        type="checkbox"
                        checked={reactionFromMe}
                        onChange={(e) => setReactionFromMe(e.target.checked)}
                        className="w-4 h-4 accent-emerald-500 cursor-pointer"
                      />
                    </label>

                    <div className="space-y-2">
                      <label className="text-xs font-semibold text-foreground">Choose Reaction</label>
                      <div className="flex items-center gap-2 flex-wrap">
                        {[
                          { id: "\u2764\uFE0F", icon: Heart, label: "Love", color: "text-rose-500" },
                          { id: "\u{1F44D}", icon: ThumbsUp, label: "Like", color: "text-emerald-500" },
                          { id: "\u{1F525}", icon: Flame, label: "Fire", color: "text-amber-500" },
                          { id: "\u2728", icon: Sparkles, label: "Sparkle", color: "text-indigo-400" },
                          { id: "\u2705", icon: CheckCircle2, label: "Check", color: "text-emerald-400" },
                          { id: "\u26A0\uFE0F", icon: AlertCircle, label: "Alert", color: "text-amber-400" }
                        ].map((item) => {
                          const IconComp = item.icon
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setReactionEmoji(item.id)}
                              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                                reactionEmoji === item.id
                                  ? "bg-emerald-500/15 border-emerald-500 text-foreground scale-105"
                                  : "border-border/40 hover:bg-muted text-muted-foreground"
                              }`}
                            >
                              <IconComp className={`w-4 h-4 ${item.color}`} />
                              <span>{item.label}</span>
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {/* Submit Action Button */}
                <Button
                  type="submit"
                  disabled={loading || !isSessionOnline}
                  className="w-full h-11 bg-emerald-600 hover:bg-emerald-500 text-white font-bold gap-2 text-sm rounded-xl shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>{loading ? "Dispatching via WhatsApp..." : "Send WhatsApp Message Now"}</span>
                </Button>

                {/* Session Offline Warning */}
                {!isSessionOnline && (
                  <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>
                      Selected session is currently offline. Please reconnect via the Sessions page or select an online session.
                    </span>
                  </div>
                )}

                {/* Send Result Feedback */}
                {sendResult && (
                  <div
                    className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 transition-all ${
                      sendResult.success
                        ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
                        : "bg-destructive/10 text-destructive border border-destructive/20"
                    }`}
                  >
                    {sendResult.success ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span className="font-semibold">{sendResult.message}</span>
                  </div>
                )}
              </form>
            </CardContent>
          </Card>

          {/* Quick Best Practices & Anti-Ban Safeguard */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm space-y-1.5">
              <div className="flex items-center gap-2 text-emerald-500 text-xs font-bold">
                <ShieldCheck className="w-4 h-4" />
                <span>Anti-Ban Human Cadence</span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Direct messages automatically mimic human typing pauses before dispatching, avoiding bulk spam flags.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm space-y-1.5">
              <div className="flex items-center gap-2 text-sky-400 text-xs font-bold">
                <Sparkles className="w-4 h-4" />
                <span>Variable & Spintax Engine</span>
              </div>
              <p className="text-[11px] text-muted-foreground leading-relaxed">
                Use <code className="text-foreground">{"{Hi|Hello}"}</code> to rotate greetings dynamically and ensure no two consecutive messages are identical.
              </p>
            </div>
          </div>
        </div>

        {/* Right Side: Interactive WhatsApp Phone Mockup & Dispatch History (5 cols) */}
        <div className="xl:col-span-5 space-y-6">
          {/* WhatsApp Phone Screen Simulator */}
          <Card className="border-border/60 shadow-lg overflow-hidden bg-zinc-950 text-white">
            <div className="p-3 bg-zinc-900/90 border-b border-zinc-800 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
                <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                <span>Live WhatsApp Screen Preview</span>
              </div>
              <Badge variant="outline" className="text-[10px] text-emerald-400 border-emerald-500/30">
                WYSIWYG
              </Badge>
            </div>

            {/* Simulated Phone Top Header */}
            <div className="bg-[#1f2c34] px-4 py-3 flex items-center justify-between border-b border-zinc-800">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-emerald-600/30 border border-emerald-500/40 flex items-center justify-center font-bold text-emerald-300 text-xs">
                  {fullRecipient().slice(-2) || "WA"}
                </div>
                <div>
                  <div className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
                    <span>+{fullRecipient() || "Recipient Phone"}</span>
                  </div>
                  <span className="text-[10px] text-emerald-400 font-medium">online</span>
                </div>
              </div>
              <div className="flex items-center gap-3 text-zinc-400 text-xs">
                <Phone className="w-4 h-4 hover:text-zinc-200" />
              </div>
            </div>

            {/* Chat Wallpaper & Message Bubble Area */}
            <div className="p-4 min-h-[300px] bg-[#0c1317] relative flex flex-col justify-end">
              <div className="space-y-3">
                {/* Bubble */}
                <div className="ml-auto max-w-[88%] bg-[#005c4b] text-zinc-100 rounded-2xl rounded-tr-xs p-3 shadow-md space-y-1.5 text-xs">
                  {/* Media Preview */}
                  {messageType === "media" && (
                    <div className="rounded-lg overflow-hidden bg-black/40 border border-white/10 p-2 text-center">
                      {mediaFile ? (
                        <div className="text-[11px] font-mono text-emerald-300 flex items-center justify-center gap-1.5 py-4">
                          <ImageIcon className="w-4 h-4" />
                          <span>{mediaFile.name}</span>
                        </div>
                      ) : mediaUrl ? (
                        <div className="text-[11px] font-mono text-sky-300 truncate py-4">
                          {mediaUrl}
                        </div>
                      ) : (
                        <div className="py-6 text-[11px] text-zinc-400 flex items-center justify-center gap-1.5">
                          <ImageIcon className="w-4 h-4" />
                          <span>Attached {mediaType} file</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Audio Preview */}
                  {messageType === "audio" && (
                    <div className="flex items-center gap-2.5 py-1">
                      <div className="w-7 h-7 rounded-full bg-emerald-500 flex items-center justify-center text-white">
                        <Mic className="w-3.5 h-3.5" />
                      </div>
                      <div className="flex-1">
                        <div className="h-1.5 bg-white/20 rounded-full overflow-hidden">
                          <div className="w-1/3 h-full bg-emerald-300 rounded-full" />
                        </div>
                        <span className="text-[9px] text-zinc-300 font-mono mt-0.5 block">0:14 Voice Note</span>
                      </div>
                    </div>
                  )}

                  {/* Poll Preview */}
                  {messageType === "poll" && (
                    <div className="space-y-2 py-1">
                      <div className="font-bold text-xs text-white flex items-center gap-1.5">
                        <Vote className="w-3.5 h-3.5 text-emerald-300" />
                        <span>{pollTitle || "Poll Question"}</span>
                      </div>
                      <div className="space-y-1 text-[11px]">
                        {pollOptions.map((opt, i) => (
                          <div
                            key={i}
                            className="flex items-center gap-2 p-1.5 rounded bg-black/20 border border-white/5"
                          >
                            <span className="w-3.5 h-3.5 rounded-full border border-zinc-400" />
                            <span>{opt}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Location Preview */}
                  {messageType === "location" && (
                    <div className="space-y-1.5 py-1">
                      <div className="rounded-lg bg-black/40 p-2 text-[11px] flex items-center gap-2 border border-white/10">
                        <MapPin className="w-4 h-4 text-rose-400 shrink-0" />
                        <div>
                          <span className="font-bold block text-white">{locName || "Location"}</span>
                          <span className="text-[10px] text-zinc-400 truncate block">
                            {locAddress || `${locLat}, ${locLng}`}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Reaction Preview */}
                  {messageType === "reaction" && (
                    <div className="text-[11px] text-zinc-300">
                      Reacting {reactionEmoji} to message: <code className="font-mono text-white">{targetMsgId || "..."}</code>
                    </div>
                  )}

                  {/* Main text / caption */}
                  {messageType === "text" && (
                    <p className="whitespace-pre-wrap leading-relaxed">
                      {messageText || "Type message body in composer to see live preview..."}
                    </p>
                  )}
                  {messageType === "media" && mediaCaption && (
                    <p className="whitespace-pre-wrap leading-relaxed text-zinc-200">{mediaCaption}</p>
                  )}

                  {/* Bubble Timestamp & Status */}
                  <div className="flex items-center justify-end gap-1 pt-1 text-[10px] text-zinc-300/80 font-mono">
                    <span>
                      {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                    <CheckCheck className="w-3.5 h-3.5 text-sky-400" />
                  </div>
                </div>
              </div>
            </div>
          </Card>

          {/* Recent Dispatches Log Card */}
          <Card className="border-border/60 shadow-md">
            <CardHeader className="p-4 border-b border-border/40 pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-xs font-bold flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-muted-foreground" />
                  Recent Dispatches in this Session
                </CardTitle>
                {history.length > 0 && (
                  <button
                    onClick={() => {
                      setHistory([])
                      localStorage.removeItem(getHistoryStorageKey(activeSession))
                    }}
                    className="text-[10px] text-muted-foreground hover:text-destructive transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-4">
              {history.length === 0 ? (
                <div className="text-center py-6 text-muted-foreground text-xs">
                  <FileCheck className="w-7 h-7 mx-auto mb-1.5 opacity-40" />
                  <span>No messages dispatched in this browser session yet.</span>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[260px] overflow-y-auto pr-1">
                  {history.map((item) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-xl bg-muted/40 hover:bg-muted/70 border border-border/40 transition-colors flex items-center justify-between text-xs gap-2"
                    >
                      <div className="truncate flex-1">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="text-[9px] font-mono py-0 px-1.5">
                            {item.type}
                          </Badge>
                          <span className="font-mono font-bold text-foreground">+{item.to}</span>
                          <span className="text-[10px] text-muted-foreground font-mono">{item.timestamp}</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {item.content}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {item.messageId && (
                          <button
                            onClick={() => {
                              setPhoneRaw(item.to)
                              setMessageType("reaction")
                              setTargetMsgId(item.messageId || "")
                              setReactionFromMe(true)
                            }}
                            className="p-1.5 rounded-md hover:bg-amber-500/10 text-muted-foreground hover:text-amber-400 transition-colors"
                            title="React to this sent message"
                          >
                            <Smile className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setPhoneRaw(item.to)
                            if (item.type === "TEXT") {
                              setMessageType("text")
                              setMessageText(item.content)
                            }
                          }}
                          className="p-1.5 rounded-md hover:bg-emerald-500/10 text-muted-foreground hover:text-emerald-500 transition-colors"
                          title="Re-populate composer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
