import { useState, useEffect } from "react"
import {
  Contact as ContactIcon,
  Search,
  RefreshCw,
  PhoneCall,
  Briefcase,
  CheckCircle2,
  ShieldCheck,
  Send,
  Copy,
  ExternalLink,
  Users,
  X,
  UserCheck,
  AlertCircle,
  Clock,
  Sparkles,
  Ban,
  Filter,
  Check,
  Phone,
  MessageSquare,
  Eye,
  Image as ImageIcon,
  Trash2
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface ContactItem {
  id?: number | string
  session_id?: string
  jid?: string
  phone?: string
  name?: string
  notify_name?: string
  verified_name?: string
  is_business?: boolean | number
  lid?: string
  img_url?: string
  avatar_url?: string
  status_text?: string
  updated_at?: string
}

interface StatMetrics {
  total: number
  business: number
  verified: number
  lids: number
}

export function Contacts() {
  const [contacts, setContacts] = useState<ContactItem[]>([])
  const [stats, setStats] = useState<StatMetrics>({ total: 0, business: 0, verified: 0, lids: 0 })
  const [sessions, setSessions] = useState<any[]>([])
  const [selectedSession, setSelectedSession] = useState<string>("all")
  const [businessFilter, setBusinessFilter] = useState<string>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [pageSize, setPageSize] = useState(20)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [syncingContactJid, setSyncingContactJid] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  // Modals state
  const [verifyModalOpen, setVerifyModalOpen] = useState(false)
  const [verifyNumber, setVerifyNumber] = useState("")
  const [verifySession, setVerifySession] = useState("")
  const [verifyResult, setVerifyResult] = useState<any>(null)
  const [verifying, setVerifying] = useState(false)

  const [detailsModalContact, setDetailsModalContact] = useState<ContactItem | null>(null)

  const [quickMsgContact, setQuickMsgContact] = useState<ContactItem | null>(null)
  const [quickMsgSession, setQuickMsgSession] = useState<string>("")
  const [quickMsgText, setQuickMsgText] = useState("")
  const [quickMsgSending, setQuickMsgSending] = useState(false)
  const [quickMsgFeedback, setQuickMsgFeedback] = useState<string | null>(null)

  // Load Sessions
  const fetchSessions = async () => {
    try {
      const res = await api.get("/sessions")
      const list = res.data?.data || res.data?.sessions || (Array.isArray(res.data) ? res.data : [])
      setSessions(list)
      if (list.length > 0 && !verifySession) {
        const firstOnline =
          list.find((s: any) => {
            const st = String(s.status || "").toUpperCase()
            return st === "CONNECTED" || st === "ONLINE" || st === "OPEN" || st === "READY"
          }) || list[0]
        setVerifySession(firstOnline.sessionId || firstOnline.session_id || firstOnline.id || "")
      }
    } catch (e) {}
  }

  // Load Contacts with Pagination & Filters
  const fetchContacts = async () => {
    setLoading(true)
    try {
      let url = `/contacts?page=${page}&limit=${pageSize}`
      if (selectedSession && selectedSession !== "all") {
        url += `&sessionId=${encodeURIComponent(selectedSession)}`
      }
      if (businessFilter !== "all") {
        url += `&isBusiness=${businessFilter}`
      }
      if (searchQuery.trim()) {
        url += `&search=${encodeURIComponent(searchQuery.trim())}`
      }

      const res: any = await api.get(url)
      // Robustly extract contacts array from res.data, res.contacts, or res directly
      const rawList: ContactItem[] = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res)
        ? res
        : Array.isArray(res.contacts)
        ? res.contacts
        : Array.isArray(res.data?.contacts)
        ? res.data.contacts
        : Array.isArray(res.data?.data)
        ? res.data.data
        : []

      setContacts(rawList)

      const total = Number(
        res.meta?.total ??
        res.pagination?.total ??
        res.total ??
        (Array.isArray(res.data) ? res.meta?.total || rawList.length : rawList.length)
      ) || 0
      setTotalCount(total)

      const computedPages = Number(res.meta?.totalPages ?? res.pagination?.totalPages) || Math.ceil((total || 1) / pageSize) || 1
      setTotalPages(computedPages)

      // Fetch stats with session filter
      try {
        const sQuery = selectedSession && selectedSession !== "all" ? `?sessionId=${encodeURIComponent(selectedSession)}` : ""
        const sRes: any = await api.get(`/contacts/stats${sQuery}`)
        const sData = sRes?.data || sRes
        if (sData) {
          setStats({
            total: Number(sData.total ?? total ?? 0),
            business: Number(sData.business || 0),
            verified: Number(sData.verified || 0),
            lids: Number(sData.lidMapped ?? sData.lids ?? 0),
          })
        }
      } catch (se) {
        // Fallback stats from local list
        setStats({
          total,
          business: rawList.filter((c: any) => Boolean(c.is_business)).length,
          verified: rawList.filter((c: any) => Boolean(c.verified_name)).length,
          lids: rawList.filter((c: any) => Boolean(c.lid)).length,
        })
      }
    } catch (e) {
      console.warn("Failed to fetch contacts", e)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchSessions()
  }, [])

  useEffect(() => {
    fetchContacts()
  }, [page, pageSize, selectedSession, businessFilter])

  // Search debounce
  useEffect(() => {
    const handler = setTimeout(() => {
      setPage(1)
      fetchContacts()
    }, 350)
    return () => clearTimeout(handler)
  }, [searchQuery])

  // Copy helper
  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text)
    setCopiedId(id)
    setTimeout(() => setCopiedId(null), 1800)
  }

  // Number Verification with Baileys
  const handleVerifyNumber = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!verifyNumber.trim() || !verifySession) return

    setVerifying(true)
    setVerifyResult(null)
    try {
      const res = await api.post("/contacts/check-number", {
        sessionId: verifySession,
        number: verifyNumber.trim(),
      })
      setVerifyResult(res.data)
    } catch (err: any) {
      setVerifyResult({ error: err.message || "Failed to query WhatsApp network." })
    } finally {
      setVerifying(false)
    }
  }

  // Sync All Contacts
  const handleSyncAll = async () => {
    setSyncing(true)
    try {
      const payload: any = {}
      if (selectedSession && selectedSession !== "all") {
        payload.sessionId = selectedSession
      }
      toast.info(selectedSession && selectedSession !== "all" 
        ? `Syncing all contacts for session [${selectedSession}]...` 
        : "Syncing contacts across all active sessions..."
      )
      const res = await api.post("/contacts/sync-all", payload)
      toast.success(res.data?.message || "Contacts sync started in background!")
      setTimeout(() => fetchContacts(), 2000)
    } catch (e: any) {
      toast.error(e.message || "Failed to start contacts sync")
    } finally {
      setSyncing(false)
    }
  }

  // Sync Single Contact Avatar & Info
  const handleSyncSingleContact = async (c: ContactItem) => {
    const rawJid = c.jid || (c.phone ? `${c.phone}@s.whatsapp.net` : "")
    if (!rawJid) return
    const sessId = (c.session_id ? c.session_id.split(",")[0].trim() : "") || (selectedSession !== "all" ? selectedSession : sessions[0]?.sessionId || sessions[0]?.id)
    
    setSyncingContactJid(rawJid)
    try {
      toast.info("Syncing contact avatar & profile...")
      const res = await api.post("/contacts/sync", { sessionId: sessId, jid: rawJid })
      if (res.data) {
        toast.success("Contact profile synced successfully!")
        fetchContacts()
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to sync contact profile")
    } finally {
      setSyncingContactJid(null)
    }
  }

  // Fetch High-Res Profile Picture in New Tab
  const handleFetchProfilePicture = async (c: ContactItem) => {
    const rawJid = c.jid || (c.phone ? `${c.phone}@s.whatsapp.net` : "")
    if (!rawJid) return
    const sessId = (c.session_id ? c.session_id.split(",")[0].trim() : "") || (selectedSession !== "all" ? selectedSession : sessions[0]?.sessionId || sessions[0]?.id)

    try {
      toast.info("Fetching profile picture from WhatsApp...")
      const res = await api.get(`/contacts/${encodeURIComponent(sessId)}/${encodeURIComponent(rawJid)}/profile-picture`)
      if (res.data && res.data.profilePictureUrl) {
        window.open(res.data.profilePictureUrl, "_blank")
        toast.success("Profile picture opened in new tab!")
        fetchContacts()
      } else {
        toast.warning("No public profile picture found for this contact.")
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to fetch profile picture")
    }
  }

  // Open Quick Message Modal with auto-selected session
  const openQuickMsg = (c: ContactItem) => {
    setQuickMsgContact(c)
    setQuickMsgText("")
    setQuickMsgFeedback(null)

    // 1. If table is filtered by a specific session, prefer it
    if (selectedSession && selectedSession !== "all") {
      setQuickMsgSession(selectedSession)
      return
    }

    // 2. If contact has a session_id, check if that session is currently online
    const cSession = c.session_id ? c.session_id.split(",")[0].trim() : ""
    if (cSession) {
      const matched = sessions.find((s: any) => {
        const sid = s.session_id || s.sessionId || String(s.id)
        const st = String(s.status || "").toUpperCase()
        return (sid === cSession || String(s.id) === cSession) && ["CONNECTED", "ONLINE", "OPEN", "READY"].includes(st)
      })
      if (matched) {
        setQuickMsgSession(matched.session_id || matched.sessionId || String(matched.id))
        return
      }
    }

    // 3. Otherwise default to first online session
    const firstOnline = sessions.find((s: any) => {
      const st = String(s.status || "").toUpperCase()
      return ["CONNECTED", "ONLINE", "OPEN", "READY"].includes(st)
    })
    setQuickMsgSession(firstOnline?.session_id || firstOnline?.sessionId || String(firstOnline?.id || ""))
  }

  // Quick Message Send
  const handleSendQuickMsg = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!quickMsgContact || !quickMsgText.trim()) return

    setQuickMsgSending(true)
    setQuickMsgFeedback(null)
    try {
      const targetPhone = quickMsgContact.phone || (quickMsgContact.jid ? quickMsgContact.jid.split("@")[0] : "")

      let sessId = quickMsgSession || ""
      if (!sessId || sessId === "all") {
        if (selectedSession && selectedSession !== "all") {
          sessId = selectedSession
        } else if (quickMsgContact.session_id && quickMsgContact.session_id !== "all") {
          sessId = quickMsgContact.session_id.split(",")[0].trim()
        }
      }

      await api.post("/messages/send-text", {
        sessionId: sessId || undefined,
        to: targetPhone,
        text: quickMsgText.trim(),
      })

      setQuickMsgFeedback("Message sent successfully!")
      setTimeout(() => {
        setQuickMsgContact(null)
        setQuickMsgText("")
        setQuickMsgFeedback(null)
      }, 1500)
    } catch (err: any) {
      setQuickMsgFeedback(`Failed: ${err.message || "Could not deliver message"}`)
    } finally {
      setQuickMsgSending(false)
    }
  }

  // Delete Contact
  const handleDeleteContact = async (c: ContactItem) => {
    const phoneNum = c.phone || (c.jid ? c.jid.split("@")[0] : "--")
    const displayName = c.verified_name || c.name || c.notify_name || `+${phoneNum}`
    const confirmed = await modalConfirm({
      title: "Delete Contact?",
      message: `Are you sure you want to delete "${displayName}" (+${phoneNum}) from your contacts directory?`,
      confirmText: "Yes, Delete",
      type: "danger",
    })
    if (!confirmed) return

    try {
      const endpoint = c.id
        ? `/contacts/${c.id}?jid=${encodeURIComponent(c.jid || "")}`
        : `/contacts?jid=${encodeURIComponent(c.jid || "")}`
      await api.delete(endpoint)
      toast.success(`Contact "${displayName}" deleted successfully!`)
      if (detailsModalContact && (detailsModalContact.id === c.id || detailsModalContact.jid === c.jid)) {
        setDetailsModalContact(null)
      }
      fetchContacts()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete contact")
    }
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Banner Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 shadow-sm">
            <ContactIcon className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
              Contacts Directory & Intelligence
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Synced WhatsApp address book, business account verification, Linked Identities (LIDs) & direct messaging.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={handleSyncAll}
            disabled={syncing}
            className="gap-1.5 text-xs h-9 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            <span>{syncing ? "Syncing..." : "Sync Directory"}</span>
          </Button>

          <Button
            size="sm"
            onClick={() => setVerifyModalOpen(true)}
            className="gap-1.5 text-xs h-9 bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer font-bold"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Verify Number</span>
          </Button>
        </div>
      </div>

      {/* Metric Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 md:gap-4">
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Total Contacts
            </span>
            <span className="text-2xl font-black text-foreground font-heading mt-1 block">
              {stats.total.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground">In active address book</span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-500">
            <Users className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Business Accounts
            </span>
            <span className="text-2xl font-black text-amber-400 font-heading mt-1 block">
              {stats.business.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground">WhatsApp Business tags</span>
          </div>
          <div className="p-3 rounded-xl bg-amber-500/10 text-amber-400">
            <Briefcase className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Verified Names
            </span>
            <span className="text-2xl font-black text-sky-400 font-heading mt-1 block">
              {stats.verified.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground">Official business names</span>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/10 text-sky-400">
            <ShieldCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Mapped LIDs
            </span>
            <span className="text-2xl font-black text-purple-400 font-heading mt-1 block">
              {stats.lids.toLocaleString()}
            </span>
            <span className="text-[10px] text-muted-foreground">Linked Identity identifiers</span>
          </div>
          <div className="p-3 rounded-xl bg-purple-500/10 text-purple-400">
            <UserCheck className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <Card className="border-border/60 shadow-sm">
        <CardContent className="p-3 sm:p-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
            {/* Search Input (5 cols) */}
            <div className="sm:col-span-5 relative">
              <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
              <Input
                placeholder="Search name, phone, LID, or about..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 h-10 text-xs bg-background/60"
              />
            </div>

            {/* Session Filter (3 cols) */}
            <div className="sm:col-span-3">
              <select
                value={selectedSession}
                onChange={(e) => {
                  setSelectedSession(e.target.value)
                  setPage(1)
                }}
                className="w-full h-10 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-500"
              >
                <option value="all">All WhatsApp Sessions</option>
                {sessions.map((s) => (
                  <option key={s.sessionId || s.id} value={s.sessionId || s.session_id || s.id}>
                    {s.sessionName || s.name || s.sessionId}
                  </option>
                ))}
              </select>
            </div>

            {/* Business Type Filter (2 cols) */}
            <div className="sm:col-span-2">
              <select
                value={businessFilter}
                onChange={(e) => {
                  setBusinessFilter(e.target.value)
                  setPage(1)
                }}
                className="w-full h-10 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-500"
              >
                <option value="all">All Accounts</option>
                <option value="1">Business Only</option>
                <option value="0">Standard Only</option>
              </select>
            </div>

            {/* Page Size (2 cols) */}
            <div className="sm:col-span-2">
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value))
                  setPage(1)
                }}
                className="w-full h-10 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-emerald-500"
              >
                <option value={20}>20 per page</option>
                <option value={50}>50 per page</option>
                <option value={100}>100 per page</option>
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Contacts Table & Mobile Card View */}
      <Card className="border-border/60 shadow-md overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-muted/40 border-b border-border/50 text-[11px] font-mono text-muted-foreground uppercase">
                <th className="py-3 px-4 w-12">Avatar</th>
                <th className="py-3 px-4">Contact Info</th>
                <th className="py-3 px-4">WhatsApp Phone & JID</th>
                <th className="py-3 px-4">Linked Identity (LID)</th>
                <th className="py-3 px-4">About / Status</th>
                <th className="py-3 px-4">Session Node</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/30">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-emerald-500" />
                    <span>Loading WhatsApp contacts...</span>
                  </td>
                </tr>
              ) : contacts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <Users className="w-8 h-8 mx-auto mb-2 opacity-30" />
                    <span>No contacts found matching criteria.</span>
                  </td>
                </tr>
              ) : (
                contacts.map((c) => {
                  const phoneNum = c.phone || (c.jid ? c.jid.split("@")[0] : "--")
                  const cleanLid = c.lid ? c.lid.split("@")[0] : ""
                  const isBiz = Boolean(c.is_business)
                  const displayName = c.verified_name || c.name || c.notify_name || `+${phoneNum}`
                  const avatarSrc = c.img_url || c.avatar_url

                  return (
                    <tr key={c.id || c.jid || phoneNum} className="hover:bg-muted/30 transition-colors">
                      {/* Avatar */}
                      <td className="py-3 px-4">
                        <div className="w-9 h-9 rounded-full bg-emerald-600/20 text-emerald-400 font-bold border border-emerald-500/30 flex items-center justify-center text-xs overflow-hidden shrink-0">
                          {avatarSrc ? (
                            <img
                              src={avatarSrc}
                              referrerPolicy="no-referrer"
                              alt=""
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
                            displayName.charAt(0).toUpperCase()
                          )}
                        </div>
                      </td>

                      {/* Contact Info */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 font-bold text-foreground">
                          <span>{displayName}</span>
                          {isBiz && (
                            <Badge variant="outline" className="text-[9px] py-0 px-1 border-amber-400/40 text-amber-400 font-mono">
                              Business
                            </Badge>
                          )}
                          {Boolean(c.verified_name) && (
                            <Badge variant="outline" className="text-[9px] py-0 px-1 border-emerald-400/40 text-emerald-400 font-mono">
                              Verified
                            </Badge>
                          )}
                        </div>
                        {c.notify_name && c.notify_name !== displayName && (
                          <span className="text-[10px] text-muted-foreground block">
                            ~{c.notify_name}
                          </span>
                        )}
                      </td>

                      {/* Phone & JID */}
                      <td className="py-3 px-4 font-mono text-[11px]">
                        <div className="flex items-center gap-1">
                          <span className="font-semibold text-foreground">+{phoneNum}</span>
                          <button
                            onClick={() => handleCopy(phoneNum, String(c.id) + "-phone")}
                            className="text-muted-foreground hover:text-emerald-500 p-0.5 rounded cursor-pointer"
                            title="Copy Phone"
                          >
                            {copiedId === String(c.id) + "-phone" ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                        <span className="text-[10px] text-muted-foreground block truncate max-w-[160px]">
                          {c.jid}
                        </span>
                      </td>

                      {/* Linked Identity (LID) */}
                      <td className="py-3 px-4 font-mono text-[11px]">
                        {cleanLid ? (
                          <div className="flex items-center gap-1">
                            <Badge variant="outline" className="text-[10px] font-mono border-purple-400/30 text-purple-400">
                              {cleanLid}
                            </Badge>
                            <button
                              onClick={() => handleCopy(cleanLid, String(c.id) + "-lid")}
                              className="text-muted-foreground hover:text-purple-400 p-0.5 rounded cursor-pointer"
                              title="Copy LID"
                            >
                              {copiedId === String(c.id) + "-lid" ? (
                                <Check className="w-3 h-3 text-purple-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-[10px] opacity-40">Not synced</span>
                        )}
                      </td>

                      {/* Status / About */}
                      <td className="py-3 px-4 max-w-[200px]">
                        <p className="text-[11px] text-muted-foreground truncate">
                          {c.status_text || "Hey there! I am using WhatsApp."}
                        </p>
                      </td>

                      {/* Session */}
                      <td className="py-3 px-4">
                        <Badge variant="outline" className="text-[10px] font-mono">
                          {c.session_id || "default"}
                        </Badge>
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openQuickMsg(c)}
                            className="h-7 text-xs px-2 gap-1 text-emerald-500 hover:bg-emerald-500/10 cursor-pointer"
                            title="Quick Message"
                          >
                            <Send className="w-3 h-3" />
                            <span className="hidden xl:inline">Message</span>
                          </Button>

                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleSyncSingleContact(c)}
                            disabled={syncingContactJid === (c.jid || (c.phone ? `${c.phone}@s.whatsapp.net` : ""))}
                            className="h-7 text-xs px-2 text-primary hover:bg-primary/10 cursor-pointer"
                            title="Sync Profile & Avatar from WhatsApp"
                          >
                            <RefreshCw className={`w-3 h-3 ${syncingContactJid === (c.jid || (c.phone ? `${c.phone}@s.whatsapp.net` : "")) ? "animate-spin text-primary" : ""}`} />
                          </Button>

                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleFetchProfilePicture(c)}
                            className="h-7 text-xs px-2 text-muted-foreground hover:text-foreground cursor-pointer"
                            title="Open High-Res Profile Picture"
                          >
                            <ImageIcon className="w-3 h-3" />
                          </Button>

                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setDetailsModalContact(c)}
                            className="h-7 text-xs px-2 cursor-pointer gap-1"
                            title="View Contact Details"
                          >
                            <Eye className="w-3 h-3" />
                            <span className="hidden xl:inline">Details</span>
                          </Button>

                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDeleteContact(c)}
                            className="h-7 text-xs px-2 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                            title="Delete Contact"
                          >
                            <Trash2 className="w-3 h-3" />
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

        {/* Mobile View Cards */}
        <div className="md:hidden divide-y divide-border/40 p-2">
          {loading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-emerald-500" />
              <span>Loading contacts...</span>
            </div>
          ) : contacts.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              <span>No contacts found.</span>
            </div>
          ) : (
            contacts.map((c) => {
              const phoneNum = c.phone || (c.jid ? c.jid.split("@")[0] : "--")
              const displayName = c.verified_name || c.name || c.notify_name || `+${phoneNum}`
              return (
                <div key={c.id || c.jid} className="p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-emerald-600/20 text-emerald-400 font-bold flex items-center justify-center text-xs overflow-hidden shrink-0">
                        {c.img_url ? (
                          <img
                            src={c.img_url}
                            referrerPolicy="no-referrer"
                            alt=""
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
                          displayName.charAt(0).toUpperCase()
                        )}
                      </div>
                      <div>
                        <span className="font-bold text-xs text-foreground block">{displayName}</span>
                        <span className="text-[10px] font-mono text-muted-foreground">+{phoneNum}</span>
                      </div>
                    </div>
                    {Boolean(c.is_business) && (
                      <Badge variant="outline" className="text-[9px] py-0 px-1 border-amber-400/40 text-amber-400">
                        Biz
                      </Badge>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-border/30">
                    <span className="text-[10px] text-muted-foreground truncate max-w-[180px]">
                      {c.status_text || "Hey there! I am using WhatsApp."}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openQuickMsg(c)}
                        className="h-7 text-xs px-2 text-emerald-500"
                        title="Quick Message"
                      >
                        <Send className="w-3 h-3" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleSyncSingleContact(c)}
                        disabled={syncingContactJid === (c.jid || (c.phone ? `${c.phone}@s.whatsapp.net` : ""))}
                        className="h-7 text-xs px-2 text-primary"
                        title="Sync Profile"
                      >
                        <RefreshCw className={`w-3 h-3 ${syncingContactJid === (c.jid || (c.phone ? `${c.phone}@s.whatsapp.net` : "")) ? "animate-spin" : ""}`} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleFetchProfilePicture(c)}
                        className="h-7 text-xs px-2 text-muted-foreground"
                        title="High-Res Picture"
                      >
                        <ImageIcon className="w-3 h-3" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setDetailsModalContact(c)}
                        className="h-7 text-[11px] px-2"
                        title="Details"
                      >
                        <Eye className="w-3 h-3" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDeleteContact(c)}
                        className="h-7 text-xs px-2 text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        title="Delete Contact"
                      >
                        <Trash2 className="w-3 h-3" />
                      </Button>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {/* Pagination Footer */}
        <div className="p-3 border-t border-border/40 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Showing {contacts.length} of {totalCount} contacts (Page {page} of {totalPages})
          </span>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(p - 1, 1))}
              className="h-7 text-xs"
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(p + 1, totalPages))}
              className="h-7 text-xs"
            >
              Next
            </Button>
          </div>
        </div>
      </Card>

      {/* MODAL 1: VERIFY NUMBER ON WHATSAPP */}
      {verifyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span>Verify Number on WhatsApp</span>
              </div>
              <button
                onClick={() => setVerifyModalOpen(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleVerifyNumber} className="p-4 sm:p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Querying WhatsApp Session</label>
                <select
                  value={verifySession}
                  onChange={(e) => setVerifySession(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold"
                >
                  {sessions.map((s) => (
                    <option key={s.sessionId || s.id} value={s.sessionId || s.session_id || s.id}>
                      {s.sessionName || s.name || s.sessionId}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Phone Number with Country Code</label>
                <Input
                  placeholder="e.g. 919876543210 (without + or spaces)"
                  value={verifyNumber}
                  onChange={(e) => setVerifyNumber(e.target.value)}
                  className="h-9 text-xs font-mono"
                  required
                />
              </div>

              <Button
                type="submit"
                disabled={verifying}
                className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl"
              >
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                <span>{verifying ? "Querying Baileys Socket..." : "Check Availability on WhatsApp"}</span>
              </Button>

              {/* Result display */}
              {verifyResult && (
                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                    verifyResult.exists
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                      : "bg-destructive/10 border-destructive/30 text-destructive"
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    {verifyResult.exists ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Registered on WhatsApp!</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-4 h-4" />
                        <span>Not Found or Unregistered</span>
                      </>
                    )}
                  </div>
                  {verifyResult.jid && (
                    <div className="text-[11px] font-mono text-foreground">
                      JID: {verifyResult.jid}
                    </div>
                  )}
                  {verifyResult.verifiedName && (
                    <div className="text-[11px] text-foreground">
                      Verified Name: {verifyResult.verifiedName}
                    </div>
                  )}
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: QUICK MESSAGE MODAL */}
      {quickMsgContact && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Send className="w-4 h-4 text-emerald-500" />
                <span>Quick WhatsApp Message</span>
              </div>
              <button
                onClick={() => setQuickMsgContact(null)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendQuickMsg} className="p-4 sm:p-5 space-y-4">
              <div className="p-3 rounded-xl bg-muted/40 border border-border/40 text-xs">
                <span className="font-bold text-foreground block">
                  To: {quickMsgContact.verified_name || quickMsgContact.name || quickMsgContact.phone}
                </span>
                <span className="text-[11px] text-muted-foreground font-mono">
                  Phone: +{quickMsgContact.phone || (quickMsgContact.jid ? quickMsgContact.jid.split("@")[0] : "")}
                </span>
              </div>

              {/* Session Selector */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                  <span>Send From WhatsApp Session</span>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    {sessions.find((s: any) => (s.session_id || s.sessionId || String(s.id)) === quickMsgSession)?.phone_number
                      ? `+${sessions.find((s: any) => (s.session_id || s.sessionId || String(s.id)) === quickMsgSession)?.phone_number}`
                      : "Auto-Selected"}
                  </span>
                </label>
                <select
                  value={quickMsgSession}
                  onChange={(e) => setQuickMsgSession(e.target.value)}
                  className="w-full text-xs rounded-xl border border-border/60 bg-background/50 px-3 py-2 text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium"
                >
                  <option value="">⚡ Auto (First Online Session)</option>
                  {sessions.map((s: any) => {
                    const sid = s.session_id || s.sessionId || String(s.id)
                    const isOnline = ["CONNECTED", "ONLINE", "OPEN", "READY"].includes(String(s.status || "").toUpperCase())
                    const sessionName = s.name || s.session_name || `Session #${s.id}`
                    const phone = s.phone_number ? `(+${s.phone_number})` : ""
                    return (
                      <option key={sid} value={sid}>
                        {isOnline ? "🟢" : "⚪"} {sessionName} {phone}
                      </option>
                    )
                  })}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Message Text</label>
                <textarea
                  rows={4}
                  value={quickMsgText}
                  onChange={(e) => setQuickMsgText(e.target.value)}
                  placeholder="Type direct WhatsApp message..."
                  className="w-full text-xs rounded-xl border border-border/60 bg-background/50 p-3 text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  required
                />
              </div>

              <Button
                type="submit"
                disabled={quickMsgSending}
                className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl"
              >
                <Send className="w-3.5 h-3.5 mr-1" />
                <span>{quickMsgSending ? "Sending Message..." : "Send Message"}</span>
              </Button>

              {quickMsgFeedback && (
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 text-xs text-center font-semibold">
                  {quickMsgFeedback}
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: CONTACT DETAILS INSPECTOR */}
      {detailsModalContact && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-lg rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Users className="w-4 h-4 text-emerald-500" />
                <span>Contact Inspector Details</span>
              </div>
              <button
                onClick={() => setDetailsModalContact(null)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 text-xs">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-full bg-emerald-600/20 border border-emerald-500/40 text-emerald-400 font-bold text-lg flex items-center justify-center overflow-hidden shrink-0">
                  {detailsModalContact.avatar_url ? (
                    <img src={detailsModalContact.avatar_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    (detailsModalContact.name || "C").charAt(0).toUpperCase()
                  )}
                </div>
                <div>
                  <h3 className="font-bold text-base text-foreground">
                    {detailsModalContact.verified_name || detailsModalContact.name || "WhatsApp Contact"}
                  </h3>
                  <span className="text-muted-foreground font-mono">
                    +{detailsModalContact.phone || detailsModalContact.jid?.split("@")[0]}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Account Type</span>
                  <span className="font-semibold text-foreground mt-0.5 block">
                    {detailsModalContact.is_business ? "Business Account" : "Standard Personal"}
                  </span>
                </div>

                <div className="p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Session Node</span>
                  <span className="font-semibold text-foreground mt-0.5 block font-mono">
                    {detailsModalContact.session_id || "default"}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5 p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Full WhatsApp JID</span>
                <span className="font-mono text-foreground select-all break-all">
                  {detailsModalContact.jid || "N/A"}
                </span>
              </div>

              {detailsModalContact.lid && (
                <div className="space-y-1.5 p-3 rounded-xl bg-muted/40 border border-border/40">
                  <span className="text-[10px] uppercase font-bold text-muted-foreground block">Linked Identity (LID)</span>
                  <span className="font-mono text-purple-400 select-all break-all">
                    {detailsModalContact.lid}
                  </span>
                </div>
              )}

              <div className="space-y-1.5 p-3 rounded-xl bg-muted/40 border border-border/40">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">Status / About Text</span>
                <p className="text-foreground leading-relaxed italic">
                  &ldquo;{detailsModalContact.status_text || "Hey there! I am using WhatsApp."}&rdquo;
                </p>
              </div>

              <div className="pt-3 border-t border-border/40 flex items-center justify-between">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => handleDeleteContact(detailsModalContact)}
                  className="gap-1.5 text-xs h-9 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Contact</span>
                </Button>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDetailsModalContact(null)}
                  className="text-xs h-9 cursor-pointer"
                >
                  Close
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
