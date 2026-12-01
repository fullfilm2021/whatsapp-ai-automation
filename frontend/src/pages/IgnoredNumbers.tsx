import { useState, useEffect, useRef } from "react"
import {
  ShieldBan,
  Plus,
  Trash2,
  Search,
  RefreshCw,
  Phone,
  AlertCircle,
  Volume2,
  VolumeX,
  Copy,
  Check,
  Bot,
  MessageSquare,
  Hand,
  Ban,
  Calendar,
  ShieldCheck,
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface IgnoredItem {
  id?: string | number
  phone_number: string
  phoneNumber?: string
  note?: string
  reason?: string
  user_id?: number
  created_at?: string
}

export function IgnoredNumbers() {
  const [numbers, setNumbers] = useState<IgnoredItem[]>([])
  const [loading, setLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")

  // Form State
  const [phoneNumberInput, setPhoneNumberInput] = useState("")
  const [noteInput, setNoteInput] = useState("")
  const [submitting, setSubmitting] = useState(false)

  // Sound State
  const [soundEnabled, setSoundEnabled] = useState(true)
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null)

  // Audio Context Ref
  const audioCtxRef = useRef<AudioContext | null>(null)

  useEffect(() => {
    fetchIgnoredNumbers()
  }, [])

  const playAlertSound = (type: "bot_loop" | "normal" = "normal") => {
    if (!soundEnabled) return
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext
      if (!AudioContextClass) return
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContextClass()
      }
      const ctx = audioCtxRef.current
      if (ctx.state === "suspended") {
        ctx.resume()
      }
      const now = ctx.currentTime
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain)
      gain.connect(ctx.destination)

      if (type === "bot_loop") {
        osc.type = "sine"
        osc.frequency.setValueAtTime(587.33, now)
        osc.frequency.exponentialRampToValueAtTime(880, now + 0.12)
        gain.gain.setValueAtTime(0.2, now)
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.35)
        osc.start(now)
        osc.stop(now + 0.35)
      } else {
        osc.type = "triangle"
        osc.frequency.setValueAtTime(659.25, now)
        gain.gain.setValueAtTime(0.15, now)
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.25)
        osc.start(now)
        osc.stop(now + 0.25)
      }
    } catch (e) {}
  }

  const fetchIgnoredNumbers = async (query = "") => {
    setLoading(true)
    try {
      const param = query ? `?search=${encodeURIComponent(query)}` : ""
      const res = await api.get(`/ignore-number${param}`)
      const list = res.data?.data || res.data?.numbers || res.data || []
      setNumbers(Array.isArray(list) ? list : [])
    } catch (err: any) {
      toast.error("Failed to load ignored numbers")
    } finally {
      setLoading(false)
    }
  }

  const handleAddNumber = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanPhone = phoneNumberInput.replace(/\D/g, "")
    if (!cleanPhone || cleanPhone.length < 6) {
      toast.error("Please enter a valid phone number (min 6 digits)")
      return
    }

    setSubmitting(true)
    try {
      await api.post("/ignore-number", {
        phone_number: cleanPhone,
        note: noteInput.trim() || "Do not trigger Gemini AI auto-reply",
      })

      const isBotLoop = /bot|loop/i.test(noteInput)
      playAlertSound(isBotLoop ? "bot_loop" : "normal")

      toast.success(`+${cleanPhone} added to ignore list`)
      setPhoneNumberInput("")
      setNoteInput("")
      fetchIgnoredNumbers(searchQuery)
    } catch (err: any) {
      toast.error(err.message || "Failed to add ignored number")
    } finally {
      setSubmitting(false)
    }
  }

  const handleRemove = async (phone: string) => {
    const confirmed = await modalConfirm({
      title: "Remove Ignored Number",
      message: `Are you sure you want to unblock and remove +${phone} from the ignore list?`,
      type: "danger",
      confirmText: "Remove from List",
    })
    if (!confirmed) return
    try {
      await api.delete(`/ignore-number/${encodeURIComponent(phone)}`)
      toast.success(`+${phone} removed from ignore list`)
      fetchIgnoredNumbers(searchQuery)
    } catch (err: any) {
      toast.error(err.message || "Failed to remove number")
    }
  }

  const copyPhone = (phone: string) => {
    navigator.clipboard.writeText(phone)
    setCopiedPhone(phone)
    toast.success(`Copied +${phone}`)
    setTimeout(() => setCopiedPhone(null), 2000)
  }

  // Calculate stats
  const totalCount = numbers.length
  const botLoopCount = numbers.filter((n) =>
    /auto-blocked|bot/i.test(n.note || n.reason || "")
  ).length
  const manualCount = totalCount - botLoopCount

  const filteredNumbers = numbers.filter((item) => {
    const p = item.phone_number || item.phoneNumber || ""
    const n = item.note || item.reason || ""
    const q = searchQuery.toLowerCase().trim()
    return !q || p.includes(q) || n.toLowerCase().includes(q)
  })

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold tracking-tight text-foreground flex items-center gap-2">
              <ShieldBan className="w-6 h-6 text-rose-500" /> Ignored Numbers Management
            </h1>
            <Badge className="bg-rose-500/10 text-rose-500 border-rose-500/30 text-xs px-2.5 py-0.5 rounded-full hidden sm:inline-flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
              Defense Active
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Manage blocked phone numbers and automated bot-to-bot loop prevention blacklist.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSoundEnabled(!soundEnabled)
              if (!soundEnabled) playAlertSound("normal")
            }}
            className="rounded-full gap-1.5 text-xs"
          >
            {soundEnabled ? (
              <>
                <Volume2 className="w-3.5 h-3.5 text-primary" />
                Sound: <strong className="text-primary">ON</strong>
              </>
            ) : (
              <>
                <VolumeX className="w-3.5 h-3.5 text-muted-foreground" />
                Sound: <strong className="text-muted-foreground">OFF</strong>
              </>
            )}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchIgnoredNumbers(searchQuery)}
            disabled={loading}
            className="rounded-full gap-1.5 text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Total Ignored
            </span>
            <div className="text-2xl font-extrabold text-rose-500 mt-1">{totalCount}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center border border-rose-500/20">
            <Ban className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              AI Bot Loop Defense
            </span>
            <div className="text-2xl font-extrabold text-amber-500 mt-1">{botLoopCount}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center border border-amber-500/20">
            <Bot className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Live Chat / Manual
            </span>
            <div className="text-2xl font-extrabold text-sky-500 mt-1">{manualCount}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-500 flex items-center justify-center border border-sky-500/20">
            <MessageSquare className="w-5 h-5" />
          </div>
        </Card>
      </div>

      {/* Main Grid: Form (Left) & Blocked Numbers List (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Form: Add Ignored Number (5 cols) */}
        <div className="lg:col-span-4">
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-4 px-5 border-b border-border/40 bg-muted/20">
              <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-rose-500" /> Add Ignored Number
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5">
              <form onSubmit={handleAddNumber} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Phone Number</label>
                  <div className="relative">
                    <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      type="tel"
                      value={phoneNumberInput}
                      onChange={(e) => setPhoneNumberInput(e.target.value)}
                      placeholder="e.g. 919830000000"
                      className="pl-9 text-xs font-mono"
                      required
                    />
                  </div>
                  <span className="text-[11px] text-muted-foreground">
                    Digits only with country code (e.g. 91 for India, 880 for BD).
                  </span>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Reason / Note</label>
                  <Input
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="e.g. Spam, Bot loop, Customer request"
                    className="text-xs"
                  />

                  {/* Quick Tag Chips */}
                  <div className="flex flex-wrap gap-1.5 pt-1.5">
                    <button
                      type="button"
                      onClick={() => setNoteInput("Spam / Promotional")}
                      className="text-[11px] px-2 py-0.5 rounded-full border border-border/60 bg-muted/30 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
                    >
                      <Ban className="w-3 h-3 text-rose-500" /> Spam
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteInput("Bot-to-bot loop detected")}
                      className="text-[11px] px-2 py-0.5 rounded-full border border-border/60 bg-muted/30 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
                    >
                      <Bot className="w-3 h-3 text-amber-500" /> Bot Loop
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteInput("Paused via Live Chat")}
                      className="text-[11px] px-2 py-0.5 rounded-full border border-border/60 bg-muted/30 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
                    >
                      <MessageSquare className="w-3 h-3 text-sky-500" /> Live Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => setNoteInput("Customer Requested Do-Not-Reply")}
                      className="text-[11px] px-2 py-0.5 rounded-full border border-border/60 bg-muted/30 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
                    >
                      <Hand className="w-3 h-3 text-violet-500" /> Do Not Reply
                    </button>
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs py-2 shadow-sm gap-2"
                >
                  <Ban className="w-3.5 h-3.5" />
                  {submitting ? "Adding to Ignore List..." : "Add to Ignore List"}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Right List: Blocked Numbers Table (7 cols) */}
        <div className="lg:col-span-8">
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-4 px-5 border-b border-border/40 bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <CardTitle className="text-sm font-bold text-foreground flex items-center gap-2">
                <ShieldBan className="w-4 h-4 text-primary" /> Blocked Numbers List ({filteredNumbers.length})
              </CardTitle>

              <div className="relative w-full sm:w-60">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search number or note..."
                  className="pl-8 h-8 text-xs bg-background"
                />
              </div>
            </CardHeader>

            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-muted/30 border-b border-border/40 text-muted-foreground font-semibold">
                    <tr>
                      <th className="py-2.5 px-4 w-10">#</th>
                      <th className="py-2.5 px-4">Phone Number</th>
                      <th className="py-2.5 px-4">Reason / Note</th>
                      <th className="py-2.5 px-4">Added Date</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {loading ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-muted-foreground">
                          <RefreshCw className="w-4 h-4 animate-spin inline mr-2 text-primary" />
                          Loading ignored numbers...
                        </td>
                      </tr>
                    ) : filteredNumbers.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-muted-foreground">
                          {searchQuery
                            ? `No numbers matching "${searchQuery}"`
                            : "No ignored numbers registered yet."}
                        </td>
                      </tr>
                    ) : (
                      filteredNumbers.map((item, index) => {
                        const phone = item.phone_number || item.phoneNumber || ""
                        const note = item.note || item.reason || "No note specified"
                        const isBot = /auto-blocked|bot/i.test(note)
                        const isChat = /chat/i.test(note)

                        return (
                          <tr key={phone || index} className="hover:bg-muted/20 transition-colors">
                            <td className="py-3 px-4 text-muted-foreground font-mono">{index + 1}</td>
                            <td className="py-3 px-4 font-mono font-semibold text-primary">
                              <div className="flex items-center gap-1.5">
                                <span>+{phone}</span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                                  onClick={() => copyPhone(phone)}
                                  title="Copy Phone"
                                >
                                  {copiedPhone === phone ? (
                                    <Check className="w-3 h-3 text-primary" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </Button>
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <Badge
                                variant="outline"
                                className={`text-[11px] font-normal px-2 py-0.5 ${
                                  isBot
                                    ? "border-amber-500/40 text-amber-500 bg-amber-500/10 font-semibold"
                                    : isChat
                                    ? "border-sky-500/40 text-sky-500 bg-sky-500/10"
                                    : "border-border/60 text-muted-foreground bg-muted/20"
                                }`}
                              >
                                {note}
                              </Badge>
                            </td>
                            <td className="py-3 px-4 text-muted-foreground text-[11px] whitespace-nowrap">
                              <div className="flex items-center gap-1 font-mono">
                                <Calendar className="w-3 h-3 text-muted-foreground/60" />
                                {item.created_at ? new Date(item.created_at).toLocaleDateString() : "Recent"}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-rose-500 hover:text-rose-600 hover:bg-rose-500/10 gap-1"
                                onClick={() => handleRemove(phone)}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
                              </Button>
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
    </div>
  )
}
