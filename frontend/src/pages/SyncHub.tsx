import { useState, useEffect } from "react"
import {
  RefreshCw,
  Smartphone,
  CheckCircle2,
  Users,
  Image as ImageIcon,
  Wifi,
  Sparkles,
  Radio,
  Eye,
  CheckCheck,
  Briefcase,
  PauseCircle,
  X,
  MessageSquare,
  ExternalLink,
  ShieldCheck,
  Activity,
  Layers,
  Search
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { modalAlert } from "@/components/ui/modal-alert"
import { toast } from "sonner"

interface SyncOverview {
  contactsCount: number
  avatarsCount: number
  threadsCount: number
  messagesTotal: number
  readTicks: number
  deliveredTicks: number
  sentTicks: number
  presenceMonitored: number
}

interface SyncedInboxItem {
  jid: string
  name: string
  phone: string
  avatar_url?: string
  status_text?: string
  last_message?: string
  is_online?: boolean
  is_business?: boolean
  is_ai_paused?: boolean
  session_id?: string
  unread_count?: number
  updated_at?: string
}

export function SyncHub() {
  const [overview, setOverview] = useState<SyncOverview>({
    contactsCount: 0,
    avatarsCount: 0,
    threadsCount: 0,
    messagesTotal: 0,
    readTicks: 0,
    deliveredTicks: 0,
    sentTicks: 0,
    presenceMonitored: 0,
  })
  const [inboxItems, setInboxItems] = useState<SyncedInboxItem[]>([])
  const [sessions, setSessions] = useState<any[]>([])
  const [selectedSession, setSelectedSession] = useState<string>("all")
  const [activeFilter, setActiveFilter] = useState<"all" | "online" | "business" | "ai_paused">("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [syncingAll, setSyncingAll] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  // Presence Radar Modal
  const [presenceModalOpen, setPresenceModalOpen] = useState(false)
  const [presenceList, setPresenceList] = useState<any[]>([])
  const [subscribeJid, setSubscribeJid] = useState("")

  // Contact Inspector Modal
  const [inspectorContact, setInspectorContact] = useState<any | null>(null)
  const [inspectorLoading, setInspectorLoading] = useState(false)

  // Fetch initial data
  const fetchAllSyncData = async () => {
    setLoading(true)
    try {
      const sessRes = await api.get("/sessions").catch(() => ({ data: [] }))
      setSessions(sessRes.data?.sessions || sessRes.data || [])

      const sessParam = selectedSession !== "all" ? `?sessionId=${selectedSession}` : ""
      const [overRes, inboxRes] = await Promise.all([
        api.get(`/sync/overview${sessParam}`).catch(() => ({ data: {} })),
        api.get(`/sync/inbox${sessParam}`).catch(() => ({ data: [] })),
      ])

      const o = overRes.data || {}
      setOverview({
        contactsCount: o.contactsCount || o.totalContacts || 0,
        avatarsCount: o.avatarsCount || 0,
        threadsCount: o.threadsCount || o.totalThreads || 0,
        messagesTotal: o.messagesTotal || 0,
        readTicks: o.readTicks || 0,
        deliveredTicks: o.deliveredTicks || 0,
        sentTicks: o.sentTicks || 0,
        presenceMonitored: o.presenceMonitored || 0,
      })

      const rawList = inboxRes.data?.inbox || inboxRes.data || []
      const mapped: SyncedInboxItem[] = rawList.map((item: any) => ({
        jid: item.jid || `${item.phone}@s.whatsapp.net`,
        name: item.name || item.verified_name || `+${item.phone}`,
        phone: item.phone || (item.jid ? item.jid.split("@")[0] : ""),
        avatar_url: item.avatar_url || item.avatar,
        status_text: item.status_text || item.status,
        last_message: item.last_message || item.snippet,
        is_online: Boolean(item.is_online),
        is_business: Boolean(item.is_business),
        is_ai_paused: Boolean(item.is_ai_paused),
        session_id: item.session_id,
        unread_count: item.unread_count || 0,
        updated_at: item.updated_at,
      }))
      setInboxItems(mapped)
    } catch (e) {
      console.warn("Failed to load sync data", e)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAllSyncData()
  }, [selectedSession])

  // Batch Sync All Contacts
  const handleBatchSync = async () => {
    setSyncingAll(true)
    try {
      await api.post("/sync/sync-all-contacts", {
        sessionId: selectedSession !== "all" ? selectedSession : undefined,
      })
      setFeedback("Batch sync dispatched: Contacts, Avatars, and Bios updated from WhatsApp servers!")
      setTimeout(() => setFeedback(null), 4000)
      fetchAllSyncData()
    } catch (err: any) {
      modalAlert({
        title: "Batch Sync Failed",
        message: err.message || "Failed to trigger batch sync",
        type: "danger",
      })
    } finally {
      setSyncingAll(false)
    }
  }

  // Open Presence Radar Modal
  const handleOpenPresenceRadar = async () => {
    setPresenceModalOpen(true)
    try {
      const res = await api.get("/sync/presence/list")
      setPresenceList(res.data?.list || res.data || [])
    } catch (e) {
      setPresenceList([])
    }
  }

  // Subscribe to Presence
  const handleSubscribePresence = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!subscribeJid.trim()) return
    try {
      const targetSess = selectedSession !== "all" ? selectedSession : sessions[0]?.sessionId || sessions[0]?.id
      await api.post("/sync/presence/subscribe", {
        sessionId: targetSess,
        jid: subscribeJid.trim(),
      })
      setSubscribeJid("")
      handleOpenPresenceRadar()
    } catch (err: any) {
      modalAlert({
        title: "Presence Error",
        message: err.message || "Failed to subscribe presence",
        type: "danger",
      })
    }
  }

  // Inspect Profile & Bio
  const handleInspectProfile = async (item: SyncedInboxItem) => {
    setInspectorContact(item)
    setInspectorLoading(true)
    try {
      const targetSess = item.session_id || (selectedSession !== "all" ? selectedSession : sessions[0]?.sessionId || sessions[0]?.id)
      const res = await api.post("/sync/profile-bio", {
        sessionId: targetSess,
        jid: item.jid,
      })
      if (res.data) {
        setInspectorContact({
          ...item,
          ...res.data,
        })
      }
    } catch (e) {
      console.warn(e)
    } finally {
      setInspectorLoading(false)
    }
  }

  // Send Blue Ticks (Mark Chat as Read on WhatsApp)
  const handleSendBlueTicks = async (item: SyncedInboxItem) => {
    try {
      const cleanPhone = item.phone.replace(/[^0-9]/g, "")
      const targetJid = item.jid || `${cleanPhone}@s.whatsapp.net`
      const sessId = item.session_id || (selectedSession !== "all" ? selectedSession : sessions[0]?.sessionId || sessions[0]?.id)
      await api.post("/sync/mark-read", { sessionId: sessId, jid: targetJid })
      toast.success(`Blue ticks (read receipt) sent to +${cleanPhone}!`)
      fetchAllSyncData()
    } catch (err: any) {
      toast.error(err.message || "Failed to send blue ticks")
    }
  }

  // Quick Subscribe Presence Radar for Individual Contact
  const handleQuickSubscribe = async (item: SyncedInboxItem) => {
    try {
      const cleanPhone = item.phone.replace(/[^0-9]/g, "")
      const targetJid = item.jid || `${cleanPhone}@s.whatsapp.net`
      const sessId = item.session_id || (selectedSession !== "all" ? selectedSession : sessions[0]?.sessionId || sessions[0]?.id)
      await api.post("/sync/presence/subscribe", { sessionId: sessId, jid: targetJid })
      toast.success(`Tracking live presence for +${cleanPhone}!`)
    } catch (err: any) {
      toast.error(err.message || "Failed to subscribe to presence radar")
    }
  }

  // Filter items
  const filteredItems = inboxItems
    .filter((item) => {
      if (activeFilter === "online") return item.is_online
      if (activeFilter === "business") return item.is_business
      if (activeFilter === "ai_paused") return item.is_ai_paused
      return true
    })
    .filter(
      (item) =>
        item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.phone.includes(searchQuery) ||
        (item.status_text && item.status_text.toLowerCase().includes(searchQuery.toLowerCase()))
    )

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Banner Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 shadow-sm">
            <RefreshCw className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading flex items-center gap-2">
              <span>Live Sync & Presence Hub</span>
              <Badge variant="outline" className="text-[10px] text-emerald-400 border-emerald-500/30">
                Socket Active
              </Badge>
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Monitor real-time WhatsApp sync: Chats, Delivery Receipts (Blue Ticks), Avatars, Bios & Presence Radar.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={selectedSession}
            onChange={(e) => setSelectedSession(e.target.value)}
            className="h-9 px-3 rounded-xl bg-card border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-500"
          >
            <option value="all">All Active Sessions</option>
            {sessions.map((s) => (
              <option key={s.sessionId || s.id} value={s.sessionId || s.session_id || s.id}>
                {s.sessionName || s.name || s.sessionId}
              </option>
            ))}
          </select>

          <Button
            variant="outline"
            size="sm"
            onClick={fetchAllSyncData}
            disabled={loading}
            className="h-9 text-xs gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>

          <Button
            size="sm"
            onClick={handleOpenPresenceRadar}
            className="h-9 text-xs bg-amber-600 hover:bg-amber-500 text-white font-bold gap-1.5 cursor-pointer"
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Presence Radar</span>
          </Button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2 font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Metric Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Synced Contacts
            </span>
            <span className="text-2xl font-black text-emerald-500 font-heading mt-1 block">
              {overview.contactsCount.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground">{overview.avatarsCount} Avatars Synced</span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-500">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Active Inbox Threads
            </span>
            <span className="text-2xl font-black text-sky-400 font-heading mt-1 block">
              {overview.threadsCount.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground">{overview.messagesTotal} Total Messages</span>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/10 text-sky-400">
            <MessageSquare className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Blue Ticks (Read)
            </span>
            <span className="text-2xl font-black text-indigo-400 font-heading mt-1 block">
              {overview.readTicks.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground font-mono">
              {overview.deliveredTicks} Deliv • {overview.sentTicks} Sent
            </span>
          </div>
          <div className="p-3 rounded-xl bg-indigo-500/10 text-indigo-400">
            <CheckCheck className="w-5 h-5" />
          </div>
        </div>

        <div
          onClick={handleOpenPresenceRadar}
          className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between cursor-pointer hover:border-amber-500/40 transition-colors"
        >
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Radar Monitored
            </span>
            <span className="text-2xl font-black text-amber-400 font-heading mt-1 block">
              {overview.presenceMonitored}
            </span>
            <span className="text-[10px] text-amber-400 flex items-center gap-1 font-semibold">
              <Eye className="w-3 h-3" />
              View Active Radar
            </span>
          </div>
          <div className="p-3 rounded-xl bg-amber-500/10 text-amber-400">
            <Radio className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filter Toolbar & Batch Sync */}
      <Card className="border-border/60 shadow-sm">
        <CardContent className="p-3 sm:p-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            {/* Search Input */}
            <div className="relative w-full sm:w-80">
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
              <Input
                placeholder="Search contact, phone, bio..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8.5 h-9 text-xs bg-background/60"
              />
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end overflow-x-auto">
              {/* Filter Pills */}
              <div className="flex items-center gap-1 bg-muted/60 p-0.5 rounded-xl border border-border/40 text-xs">
                {[
                  { id: "all", label: "All" },
                  { id: "online", label: "Online" },
                  { id: "business", label: "Business" },
                  { id: "ai_paused", label: "AI Paused" },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setActiveFilter(f.id as any)}
                    className={`px-3 py-1 rounded-lg font-semibold transition-all cursor-pointer ${
                      activeFilter === f.id
                        ? "bg-emerald-500 text-white shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Batch Sync Button */}
              <Button
                size="sm"
                variant="outline"
                disabled={syncingAll}
                onClick={handleBatchSync}
                className="h-9 text-xs gap-1.5 cursor-pointer shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? "animate-spin" : ""}`} />
                <span>{syncingAll ? "Syncing..." : "Sync All"}</span>
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Synced Inbox Table */}
      <Card className="border-border/60 shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-muted/40 border-b border-border/50 text-[10px] font-mono text-muted-foreground uppercase">
                <th className="py-3 px-4 w-12">Avatar</th>
                <th className="py-3 px-4">Contact Profile</th>
                <th className="py-3 px-4">Live Presence</th>
                <th className="py-3 px-4">WhatsApp Bio / Status</th>
                <th className="py-3 px-4">Recent Message</th>
                <th className="py-3 px-4">Session Node</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-emerald-500" />
                    <span>Loading synced live hub data...</span>
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <span>No synced contacts or threads found. Click Sync All above to pull fresh data.</span>
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => (
                  <tr key={item.jid} className="hover:bg-muted/30 transition-colors">
                    {/* Avatar */}
                    <td className="py-3 px-4">
                      <div className="w-10 h-10 rounded-full bg-emerald-600/20 text-emerald-400 font-bold border border-emerald-500/30 flex items-center justify-center text-xs overflow-hidden shrink-0">
                        {item.avatar_url ? (
                          <img src={item.avatar_url} alt="" className="w-full h-full object-cover" />
                        ) : (
                          item.name.charAt(0).toUpperCase()
                        )}
                      </div>
                    </td>

                    {/* Contact Profile */}
                    <td className="py-3 px-4">
                      <span className="font-bold text-foreground block">{item.name}</span>
                      <span className="text-[10px] font-mono text-muted-foreground block">
                        +{item.phone}
                      </span>
                    </td>

                    {/* Live Presence */}
                    <td className="py-3 px-4">
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-bold ${
                          item.is_online
                            ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {item.is_online ? "Online" : "Offline"}
                      </Badge>
                    </td>

                    {/* Bio / Status */}
                    <td className="py-3 px-4 max-w-[200px]">
                      <p className="text-[11px] text-muted-foreground truncate italic">
                        {item.status_text || "Hey there! I am using WhatsApp."}
                      </p>
                    </td>

                    {/* Recent Message */}
                    <td className="py-3 px-4 max-w-[200px]">
                      <p className="text-[11px] text-foreground truncate">
                        {item.last_message || "--"}
                      </p>
                    </td>

                    {/* Session */}
                    <td className="py-3 px-4">
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {item.session_id || "default"}
                      </Badge>
                    </td>

                    {/* Actions */}
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleSendBlueTicks(item)}
                          className="h-7 text-xs px-2 text-sky-400 hover:bg-sky-500/10 cursor-pointer gap-1"
                          title="Send Blue Ticks (Mark as Read on WhatsApp)"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span className="hidden xl:inline">Blue Ticks</span>
                        </Button>

                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleQuickSubscribe(item)}
                          className="h-7 text-xs px-2 text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                          title="Track in Live Presence Radar"
                        >
                          <Radio className="w-3.5 h-3.5" />
                        </Button>

                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleInspectProfile(item)}
                          className="h-7 text-xs px-2 text-foreground hover:bg-muted cursor-pointer gap-1"
                          title="Inspect Profile & Bio"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span className="hidden xl:inline">Inspect</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* PRESENCE RADAR MODAL */}
      {presenceModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Radio className="w-4 h-4 text-amber-500" />
                <span>Live Presence Radar & Watchlist</span>
              </div>
              <button onClick={() => setPresenceModalOpen(false)} className="text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <form onSubmit={handleSubscribePresence} className="flex gap-2">
                <Input
                  placeholder="Enter phone with country code (e.g. 919876543210)..."
                  value={subscribeJid}
                  onChange={(e) => setSubscribeJid(e.target.value)}
                  className="h-9 text-xs font-mono"
                  required
                />
                <Button type="submit" className="h-9 bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs shrink-0">
                  Track Presence
                </Button>
              </form>

              <div className="space-y-2 max-h-[300px] overflow-y-auto">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                  Actively Monitored Contacts ({presenceList.length})
                </span>
                {presenceList.length === 0 ? (
                  <div className="text-center py-6 text-muted-foreground">
                    <span>No contacts tracked in radar yet. Add a phone above to monitor online/typing state.</span>
                  </div>
                ) : (
                  presenceList.map((p, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl bg-muted/40 border border-border/40 flex items-center justify-between"
                    >
                      <span className="font-mono font-bold text-foreground">+{p.phone || p.jid}</span>
                      <Badge variant="outline" className="text-[10px] font-mono">
                        {p.last_presence || "Active"}
                      </Badge>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONTACT INSPECTOR MODAL */}
      {inspectorContact && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Users className="w-4 h-4 text-emerald-500" />
                <span>Contact Sync Inspector</span>
              </div>
              <button onClick={() => setInspectorContact(null)} className="text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-full bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 font-bold text-lg flex items-center justify-center overflow-hidden shrink-0">
                  {inspectorContact.avatar_url ? (
                    <img src={inspectorContact.avatar_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    inspectorContact.name.charAt(0).toUpperCase()
                  )}
                </div>
                <div>
                  <h4 className="font-bold text-sm text-foreground">{inspectorContact.name}</h4>
                  <span className="text-muted-foreground font-mono">+{inspectorContact.phone}</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-muted/40 border border-border/40 space-y-1">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">WhatsApp Bio / Status</span>
                <p className="text-foreground leading-relaxed italic">
                  &ldquo;{inspectorContact.status_text || "Hey there! I am using WhatsApp."}&rdquo;
                </p>
              </div>

              <div className="p-3 rounded-xl bg-muted/40 border border-border/40 font-mono text-[11px] text-muted-foreground">
                Target JID: {inspectorContact.jid}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
