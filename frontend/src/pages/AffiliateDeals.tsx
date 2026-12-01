import { useState, useEffect } from "react"
import {
  ShoppingBag,
  ExternalLink,
  Sparkles,
  RefreshCw,
  Send,
  Copy,
  Check,
  CheckCircle2,
  AlertCircle,
  Smartphone,
  Users,
  Settings as SettingsIcon,
  Tag,
  Zap,
  Flame,
  ArrowRight,
  TrendingUp,
  Clock,
  ShieldCheck,
  Percent,
  Layers,
  Image as ImageIcon
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface GroupItem {
  id: string
  name: string
  participantsCount?: number
  desc?: string
}

interface DealItem {
  title: string
  originalUrl?: string
  affiliateUrl: string
  image?: string | null
  price?: string
  originalPrice?: string | null
  discountPercent?: number | null
  rating?: string
  category?: string
  formattedMessage?: string
}

interface AffiliateSettings {
  amazonTag: string
  earnkaroId: string
  targetSessionId: string
  targetGroups: string[]
  autoPostEnabled: boolean
  postIntervalHours: number
  lastPostAt?: string | null
}

export function AffiliateDeals() {
  const [activeTab, setActiveTab] = useState<"convert" | "groups" | "curated" | "history">("convert")
  const [loading, setLoading] = useState(false)
  const [fetchingMeta, setFetchingMeta] = useState(false)
  const [broadcasting, setBroadcasting] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [savedSuccess, setSavedSuccess] = useState(false)

  // Settings
  const [settings, setSettings] = useState<AffiliateSettings>({
    amazonTag: "tvgo-21",
    earnkaroId: "662107",
    targetSessionId: "",
    targetGroups: [],
    autoPostEnabled: false,
    postIntervalHours: 2,
    lastPostAt: null
  })

  // Connected Sessions
  const [sessions, setSessions] = useState<any[]>([])
  const [selectedSession, setSelectedSession] = useState<string>("")

  // Available Groups for Selected Session
  const [availableGroups, setAvailableGroups] = useState<GroupItem[]>([])
  const [loadingGroups, setLoadingGroups] = useState(false)
  const [groupSearch, setGroupSearch] = useState("")
  const [manualGroupId, setManualGroupId] = useState("")
  const [manualGroupName, setManualGroupName] = useState("")

  // Instant Deal Converter State
  const [rawUrl, setRawUrl] = useState("")
  const [currentDeal, setCurrentDeal] = useState<DealItem | null>(null)
  const [customCaption, setCustomCaption] = useState("")

  // Curated Deals & History
  const [curatedDeals, setCuratedDeals] = useState<any[]>([])
  const [history, setHistory] = useState<any[]>([])
  const [selectedCategory, setSelectedCategory] = useState<string>("All")
  const [dealSearch, setDealSearch] = useState<string>("")
  const [refreshingRealtime, setRefreshingRealtime] = useState(false)
  const [lastUpdatedTime, setLastUpdatedTime] = useState<string>("Just now")
  const [isRealtimeFeed, setIsRealtimeFeed] = useState<boolean>(true)

  // Helper to unpack API responses cleanly
  const unpack = (res: any) => {
    if (!res) return null
    if (Array.isArray(res)) return res
    if (Array.isArray(res.data)) return res.data
    if (res.data?.data) return res.data.data
    return res.data !== undefined ? res.data : res
  }

  // 1. Load initial settings, sessions, and curated deals
  const loadInitialData = async () => {
    setLoading(true)
    try {
      // Load Settings
      const setRes = await api.get("/affiliate/settings")
      const s = unpack(setRes)
      if (s) {
        setSettings({
          amazonTag: s.amazonTag || "tvgo-21",
          earnkaroId: s.earnkaroId || "662107",
          targetSessionId: s.targetSessionId || "",
          targetGroups: Array.isArray(s.targetGroups) ? s.targetGroups : [],
          autoPostEnabled: Boolean(s.autoPostEnabled),
          postIntervalHours: s.postIntervalHours || 2,
          lastPostAt: s.lastPostAt || null,
        })
        if (s.targetSessionId) {
          setSelectedSession(s.targetSessionId)
        }
      }

      // Load Sessions
      const sessRes = await api.get("/sessions")
      const rawSess = unpack(sessRes)
      const sessList = Array.isArray(rawSess) ? rawSess : []
      setSessions(sessList)

      const activeSess = sessList.find((s: any) => s.status === "CONNECTED") || sessList[0]
      if (activeSess) {
        setSelectedSession((prev) => prev || activeSess.session_id)
      }

      // Load Curated Realtime Deals
      await fetchCuratedDeals(false)

      // Load History
      const histRes = await api.get("/affiliate/history")
      const hList = unpack(histRes)
      if (Array.isArray(hList)) {
        setHistory(hList)
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to load affiliate data")
    } finally {
      setLoading(false)
    }
  }

  // Fetch real-time deals directly from Amazon
  const fetchCuratedDeals = async (force: boolean = false) => {
    setRefreshingRealtime(true)
    try {
      const url = force ? "/affiliate/curated?refresh=true" : "/affiliate/curated"
      const curRes = await api.get(url)
      const data = unpack(curRes)
      if (Array.isArray(data)) {
        setCuratedDeals(data)
      } else if (data && Array.isArray(data.deals)) {
        setCuratedDeals(data.deals)
        if (data.lastUpdated) setLastUpdatedTime(data.lastUpdated)
        if (data.isRealtime !== undefined) setIsRealtimeFeed(data.isRealtime)
      }
      if (force) {
        toast.success("Refreshed live real-time offers directly from Amazon!")
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to fetch real-time deals")
    } finally {
      setRefreshingRealtime(false)
    }
  }

  useEffect(() => {
    loadInitialData()
  }, [])

  // 2. Fetch groups when selectedSession changes
  const fetchSessionGroups = async (sessId: string) => {
    if (!sessId) return
    setLoadingGroups(true)
    try {
      const res = await api.get(`/affiliate/groups/${sessId}`)
      const rawGroups = unpack(res)
      const grps = Array.isArray(rawGroups) ? rawGroups : []
      setAvailableGroups(grps)
      if (grps.length === 0) {
        toast.info("No groups found in this WhatsApp session. You can also add groups manually below.")
      } else {
        toast.success(`Found ${grps.length} active WhatsApp group(s)!`)
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to fetch groups from WhatsApp session")
      setAvailableGroups([])
    } finally {
      setLoadingGroups(false)
    }
  }

  useEffect(() => {
    if (selectedSession) {
      fetchSessionGroups(selectedSession)
    }
  }, [selectedSession])

  // 3. Convert & Fetch Product Metadata
  const handleConvertUrl = async (urlToConvert?: string) => {
    const target = (urlToConvert || rawUrl).trim()
    if (!target) {
      toast.error("Please enter a valid Amazon or Flipkart product URL.")
      return
    }

    setFetchingMeta(true)
    try {
      const res = await api.post("/affiliate/convert", { url: target })
      if (res.data?.data) {
        const deal = res.data.data
        setCurrentDeal(deal)
        setCustomCaption(deal.formattedMessage || "")
        toast.success("Product converted with your affiliate tag!")
        setActiveTab("convert")
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to extract product details")
    } finally {
      setFetchingMeta(false)
    }
  }

  // 4. Save Settings & Target Groups
  const handleSaveSettings = async () => {
    setSavingSettings(true)
    try {
      const payload = {
        ...settings,
        targetSessionId: selectedSession,
      }
      const res = await api.post("/affiliate/settings", payload)
      const data = unpack(res)
      if (data) {
        setSettings(data)
        setSavedSuccess(true)
        toast.success(`Saved! ${data.targetGroups?.length || 0} group(s) & affiliate IDs updated in database.`)
        setTimeout(() => setSavedSuccess(false), 2500)
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to save settings")
    } finally {
      setSavingSettings(false)
    }
  }

  // 5. Toggle Group Selection
  const toggleGroupSelection = (groupId: string) => {
    setSettings((prev) => {
      const current = prev.targetGroups || []
      const exists = current.includes(groupId)
      const updated = exists ? current.filter((id) => id !== groupId) : [...current, groupId]
      return { ...prev, targetGroups: updated }
    })
  }

  const selectAllGroups = () => {
    const allIds = availableGroups.map((g) => g.id)
    setSettings((prev) => ({ ...prev, targetGroups: allIds }))
  }

  const deselectAllGroups = () => {
    setSettings((prev) => ({ ...prev, targetGroups: [] }))
  }

  // Add Group Manually
  const handleAddManualGroup = () => {
    const rawId = manualGroupId.trim()
    if (!rawId) {
      toast.error("Please enter a WhatsApp Group JID or phone number.")
      return
    }
    const cleanId = rawId.includes("@") ? rawId : `${rawId}@g.us`
    const displayName = manualGroupName.trim() || cleanId
    setAvailableGroups((prev) => {
      if (prev.some((g) => g.id === cleanId)) return prev
      return [{ id: cleanId, name: displayName, participantsCount: 0 }, ...prev]
    })
    toggleGroupSelection(cleanId)
    setManualGroupId("")
    setManualGroupName("")
    toast.success(`Group added & selected: ${displayName}`)
  }

  // 6. Broadcast Deal to Selected Groups
  const handleBroadcastDeal = async () => {
    if (!currentDeal) {
      toast.error("Please create or select a deal first.")
      return
    }

    const targetSess = selectedSession || settings.targetSessionId
    if (!targetSess) {
      toast.error("Please connect and select a WhatsApp session.")
      return
    }

    const targetGroups = settings.targetGroups || []
    if (targetGroups.length === 0) {
      toast.error("No target groups selected! Please select groups in the 'Target Groups' tab.")
      setActiveTab("groups")
      return
    }

    const confirmed = await modalConfirm({
      title: "Broadcast Deal to WhatsApp Groups",
      message: `Are you sure you want to broadcast this deal to ${targetGroups.length} selected WhatsApp group(s)?`,
      type: "info",
      confirmText: "Broadcast Now",
    })
    if (!confirmed) return

    setBroadcasting(true)
    toast.info(`Broadcasting deal to ${targetGroups.length} group(s)...`)
    try {
      const payload = {
        sessionId: targetSess,
        groupJids: targetGroups,
        dealData: {
          ...currentDeal,
          formattedMessage: customCaption,
        },
      }
      const res = await api.post("/affiliate/broadcast", payload)
      if (res.data?.success) {
        toast.success(`Successfully broadcasted to ${targetGroups.length} groups!`)
        // Refresh history
        const histRes = await api.get("/affiliate/history")
        if (histRes.data?.data) setHistory(histRes.data.data)
      }
    } catch (err: any) {
      toast.error(err.message || "Broadcast failed")
    } finally {
      setBroadcasting(false)
    }
  }

  // Filter groups
  const filteredGroups = availableGroups.filter((g) =>
    g.name.toLowerCase().includes(groupSearch.toLowerCase())
  )

  return (
    <div className="space-y-6 pb-12">
      {/* Header Banner */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-amber-500/10 via-emerald-500/10 to-primary/10 border border-border/50 p-6 sm:p-8 backdrop-blur-xl">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-amber-500 to-emerald-500 flex items-center justify-center text-white shadow-lg shadow-amber-500/20">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
                Affiliate Deals & Loot Hub
                <Badge variant="outline" className="text-amber-500 border-amber-500/30 text-xs">
                  Admin Only
                </Badge>
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
              Monetize your WhatsApp groups with automated Amazon (<span className="text-amber-400 font-mono font-bold">tvgo-21</span>) and EarnKaro (<span className="text-emerald-400 font-mono font-bold">662107</span>) referral commissions.
              Zero AI token cost.
            </p>
          </div>

          {/* Quick Metrics Bar */}
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="px-3 py-2 rounded-xl bg-background/60 border border-border/40 backdrop-blur-sm text-left">
              <div className="text-[10px] text-muted-foreground uppercase font-mono">Amazon Tag</div>
              <div className="text-xs sm:text-sm font-bold font-mono text-amber-500">{settings.amazonTag}</div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-background/60 border border-border/40 backdrop-blur-sm text-left">
              <div className="text-[10px] text-muted-foreground uppercase font-mono">EarnKaro ID</div>
              <div className="text-xs sm:text-sm font-bold font-mono text-emerald-500">{settings.earnkaroId}</div>
            </div>
            <div className="px-3 py-2 rounded-xl bg-background/60 border border-border/40 backdrop-blur-sm text-left">
              <div className="text-[10px] text-muted-foreground uppercase font-mono">Selected Groups</div>
              <div className="text-xs sm:text-sm font-bold font-mono text-primary">
                {settings.targetGroups?.length || 0} Groups
              </div>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-2 mt-6 pt-4 border-t border-border/40 overflow-x-auto">
          <Button
            variant={activeTab === "convert" ? "default" : "ghost"}
            size="sm"
            onClick={() => setActiveTab("convert")}
            className="text-xs gap-1.5 h-8"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Instant Deal Creator
          </Button>
          <Button
            variant={activeTab === "groups" ? "default" : "ghost"}
            size="sm"
            onClick={() => setActiveTab("groups")}
            className="text-xs gap-1.5 h-8 relative"
          >
            <Users className="w-3.5 h-3.5" />
            Target WhatsApp Groups
            {(settings.targetGroups?.length || 0) > 0 && (
              <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                activeTab === "groups" ? "bg-black/30 text-white" : "bg-primary/20 text-primary"
              }`}>
                {settings.targetGroups.length}
              </span>
            )}
          </Button>
          <Button
            variant={activeTab === "curated" ? "default" : "ghost"}
            size="sm"
            onClick={() => {
              setActiveTab("curated")
              fetchCuratedDeals(false)
            }}
            className="text-xs gap-1.5 h-8"
          >
            <Flame className="w-3.5 h-3.5 text-amber-500" />
            Live Loot Deals (Realtime)
            {curatedDeals.length > 0 && (
              <span className={`ml-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                activeTab === "curated" ? "bg-black/35 text-white shadow-sm" : "bg-emerald-500/20 text-emerald-400"
              }`}>
                {curatedDeals.length} Live
              </span>
            )}
          </Button>
          <Button
            variant={activeTab === "history" ? "default" : "ghost"}
            size="sm"
            onClick={() => setActiveTab("history")}
            className="text-xs gap-1.5 h-8"
          >
            <Clock className="w-3.5 h-3.5" />
            Broadcast History
          </Button>
        </div>
      </div>

      {/* TAB 1: INSTANT DEAL CREATOR */}
      {activeTab === "convert" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Input & Form */}
          <div className="lg:col-span-6 space-y-6">
            <Card className="p-5 space-y-4">
              <div className="space-y-1">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Tag className="w-4 h-4 text-amber-500" />
                  Paste Any Product Link
                </h3>
                <p className="text-xs text-muted-foreground">
                  Paste any raw Amazon or Flipkart URL. The system will automatically attach your affiliate tag and extract metadata.
                </p>
              </div>

              <div className="flex gap-2">
                <Input
                  placeholder="https://www.amazon.in/dp/B09... or https://dl.flipkart.com/..."
                  value={rawUrl}
                  onChange={(e) => setRawUrl(e.target.value)}
                  className="font-mono text-xs"
                />
                <Button
                  onClick={() => handleConvertUrl()}
                  disabled={fetchingMeta || !rawUrl.trim()}
                  className="gap-1.5 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${fetchingMeta ? "animate-spin" : ""}`} />
                  {fetchingMeta ? "Extracting..." : "Convert"}
                </Button>
              </div>

              {/* Quick Preset Buttons */}
              <div className="pt-2">
                <div className="text-[11px] font-medium text-muted-foreground mb-1.5">Try sample product links:</div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={() => {
                      setRawUrl("https://www.amazon.in/dp/B09N3ZNHTY")
                      handleConvertUrl("https://www.amazon.in/dp/B09N3ZNHTY")
                    }}
                    className="text-[11px] px-2.5 py-1 rounded-md bg-muted/60 hover:bg-muted text-foreground border border-border/40 transition-colors"
                  >
                    🎧 boAt Airdopes (80% Off)
                  </button>
                  <button
                    onClick={() => {
                      setRawUrl("https://www.amazon.in/dp/B0B6BLTGTT")
                      handleConvertUrl("https://www.amazon.in/dp/B0B6BLTGTT")
                    }}
                    className="text-[11px] px-2.5 py-1 rounded-md bg-muted/60 hover:bg-muted text-foreground border border-border/40 transition-colors"
                  >
                    ⌚ Noise Smartwatch (80% Off)
                  </button>
                  <button
                    onClick={() => {
                      setRawUrl("https://www.amazon.in/dp/B08HV83HL3")
                      handleConvertUrl("https://www.amazon.in/dp/B08HV83HL3")
                    }}
                    className="text-[11px] px-2.5 py-1 rounded-md bg-muted/60 hover:bg-muted text-foreground border border-border/40 transition-colors"
                  >
                    🔋 Mi 10000mAh Power Bank
                  </button>
                </div>
              </div>
            </Card>

            {/* Extracted Details & Caption Editor */}
            {currentDeal && (
              <Card className="p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Percent className="w-4 h-4 text-emerald-500" />
                    Monetized Affiliate Link
                  </h3>
                  <Badge variant="outline" className="text-emerald-500 border-emerald-500/30 text-[10px] font-mono">
                    Tagged: {settings.amazonTag}
                  </Badge>
                </div>

                <div className="p-3 rounded-xl bg-background/50 border border-border/50 flex items-center justify-between gap-3">
                  <span className="text-xs font-mono text-foreground truncate">{currentDeal.affiliateUrl}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      navigator.clipboard.writeText(currentDeal.affiliateUrl)
                      setCopiedLink(true)
                      toast.success("Affiliate link copied!")
                      setTimeout(() => setCopiedLink(false), 2000)
                    }}
                    className="h-7 px-2 text-xs shrink-0"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  </Button>
                </div>

                {/* Edit Caption */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-muted-foreground">
                    WhatsApp Message Text (Customizable):
                  </label>
                  <textarea
                    rows={8}
                    value={customCaption}
                    onChange={(e) => setCustomCaption(e.target.value)}
                    className="w-full text-xs font-mono p-3 rounded-xl border border-border/50 bg-background/60 focus:outline-none focus:ring-1 focus:ring-primary leading-relaxed"
                  />
                </div>

                {/* Broadcast Action Bar */}
                <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-border/40">
                  <div className="text-xs text-muted-foreground flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-primary" />
                    Target: <strong className="text-foreground">{settings.targetGroups?.length || 0}</strong> groups selected
                  </div>

                  <Button
                    onClick={handleBroadcastDeal}
                    disabled={broadcasting || (settings.targetGroups?.length || 0) === 0}
                    className="w-full sm:w-auto gap-2 bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-white font-medium"
                  >
                    <Send className={`w-3.5 h-3.5 ${broadcasting ? "animate-pulse" : ""}`} />
                    {broadcasting ? "Broadcasting..." : `Broadcast to ${settings.targetGroups?.length || 0} Groups`}
                  </Button>
                </div>
              </Card>
            )}
          </div>

          {/* Live WhatsApp Preview */}
          <div className="lg:col-span-6 space-y-4">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-border/40 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-emerald-500" />
                  <h3 className="text-sm font-bold">WhatsApp Group Live Preview</h3>
                </div>
                <Badge variant="outline" className="text-xs">
                  What members will see
                </Badge>
              </div>

              {currentDeal ? (
                <div className="p-4 rounded-2xl bg-zinc-950 border border-zinc-800 shadow-xl max-w-md mx-auto space-y-3">
                  {/* WhatsApp Message Bubble */}
                  <div className="rounded-xl bg-[#005c4b] text-white p-3 space-y-2 shadow-md">
                    {/* Image Preview */}
                    {currentDeal.image && (
                      <div className="rounded-lg overflow-hidden border border-white/10 bg-black/20 max-h-56 flex items-center justify-center">
                        <img
                          src={currentDeal.image}
                          alt={currentDeal.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-auto object-contain max-h-52"
                        />
                      </div>
                    )}

                    {/* Formatted Text Preview */}
                    <div className="text-xs whitespace-pre-line leading-relaxed font-sans">
                      {customCaption || currentDeal.formattedMessage}
                    </div>

                    <div className="text-[10px] text-emerald-200/60 text-right">
                      Just now ✓✓
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-12 text-center text-muted-foreground space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-muted/40 mx-auto flex items-center justify-center text-muted-foreground/60">
                    <ShoppingBag className="w-6 h-6" />
                  </div>
                  <p className="text-xs">Paste an Amazon/Flipkart product link to see the live WhatsApp preview here.</p>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: TARGET WHATSAPP GROUPS & SETTINGS */}
      {activeTab === "groups" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Settings Column */}
          <div className="lg:col-span-5 space-y-6">
            <Card className="p-5 space-y-4">
              <div className="space-y-1">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <SettingsIcon className="w-4 h-4 text-primary" />
                  Affiliate Accounts Configuration
                </h3>
                <p className="text-xs text-muted-foreground">
                  Your tracking tags used to earn commissions on clicks and sales.
                </p>
              </div>

              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-muted-foreground">
                    Amazon Associates Store ID / Tag:
                  </label>
                  <Input
                    value={settings.amazonTag}
                    onChange={(e) => setSettings({ ...settings, amazonTag: e.target.value.trim() })}
                    placeholder="e.g. tvgo-21"
                    className="font-mono text-xs"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    All Amazon.in links will automatically be monetized with this tag.
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-muted-foreground">
                    EarnKaro User ID (Flipkart/Myntra/Ajio):
                  </label>
                  <Input
                    value={settings.earnkaroId}
                    onChange={(e) => setSettings({ ...settings, earnkaroId: e.target.value.trim() })}
                    placeholder="e.g. 662107"
                    className="font-mono text-xs"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Used to monetize Flipkart, Myntra, and other Indian store deals.
                  </p>
                </div>

                {/* Session Selector */}
                <div className="space-y-1 pt-2 border-t border-border/40">
                  <label className="text-xs font-semibold text-muted-foreground">
                    Send Deals From WhatsApp Session:
                  </label>
                  <select
                    value={selectedSession}
                    onChange={(e) => setSelectedSession(e.target.value)}
                    className="w-full text-xs font-mono p-2.5 rounded-lg border border-border/50 bg-background text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="">-- Select Connected WhatsApp Session --</option>
                    {sessions.map((s) => (
                      <option key={s.session_id} value={s.session_id}>
                        {s.name || s.session_id} ({s.phone_number || "Connected"})
                      </option>
                    ))}
                  </select>
                </div>

                <Button 
                  onClick={handleSaveSettings} 
                  disabled={savingSettings}
                  className={`w-full gap-1.5 text-xs font-medium transition-all ${
                    savedSuccess 
                      ? "bg-emerald-600 hover:bg-emerald-500 text-white" 
                      : "bg-primary hover:bg-primary/90 text-primary-foreground"
                  }`}
                >
                  {savingSettings ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Saving to Database...
                    </>
                  ) : savedSuccess ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Settings Saved! ✓
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Save Affiliate Settings
                    </>
                  )}
                </Button>
              </div>
            </Card>
          </div>

          {/* Group Picker Column */}
          <div className="lg:col-span-7 space-y-4">
            <Card className="p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/40 pb-3">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Users className="w-4 h-4 text-emerald-500" />
                    Select Target WhatsApp Groups
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Choose which groups should receive the loot deals and discount offers.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => fetchSessionGroups(selectedSession)}
                    disabled={loadingGroups || !selectedSession}
                    className="h-7 px-2 text-xs"
                    title="Reload Groups from WhatsApp"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingGroups ? "animate-spin" : ""}`} />
                  </Button>
                  <Button variant="outline" size="sm" onClick={selectAllGroups} className="h-7 px-2 text-xs">
                    Select All
                  </Button>
                  <Button variant="ghost" size="sm" onClick={deselectAllGroups} className="h-7 px-2 text-xs">
                    Clear
                  </Button>
                </div>
              </div>

              {/* Search Bar */}
              <div className="relative">
                <Input
                  placeholder="Filter groups by name..."
                  value={groupSearch}
                  onChange={(e) => setGroupSearch(e.target.value)}
                  className="text-xs pl-3"
                />
              </div>

              {/* Group List */}
              {loadingGroups ? (
                <div className="p-8 text-center text-xs text-muted-foreground space-y-2">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto text-primary" />
                  <p>Fetching active groups from your WhatsApp session...</p>
                </div>
              ) : filteredGroups.length > 0 ? (
                <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                  {filteredGroups.map((g) => {
                    const isSelected = (settings.targetGroups || []).includes(g.id)
                    return (
                      <div
                        key={g.id}
                        onClick={() => toggleGroupSelection(g.id)}
                        className={`p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                          isSelected
                            ? "bg-primary/10 border-primary/40 shadow-sm"
                            : "bg-background/40 border-border/40 hover:bg-muted/50"
                        }`}
                      >
                        <div className="flex items-center gap-3 truncate">
                          <div
                            className={`w-5 h-5 rounded-md flex items-center justify-center border transition-colors ${
                              isSelected
                                ? "bg-primary text-white border-primary"
                                : "border-border/60 bg-background"
                            }`}
                          >
                            {isSelected && <Check className="w-3.5 h-3.5" />}
                          </div>
                          <div className="truncate">
                            <div className="text-xs font-semibold text-foreground truncate">{g.name}</div>
                            <div className="text-[10px] text-muted-foreground font-mono truncate">{g.id}</div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {g.participantsCount ? (
                            <Badge variant="outline" className="text-[10px] font-mono">
                              {g.participantsCount} members
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-muted-foreground space-y-2">
                  <Users className="w-6 h-6 mx-auto opacity-50" />
                  <p>No groups found. Make sure your WhatsApp session is connected and you are a member of groups.</p>
                </div>
              )}

              {/* Manual Group Adder */}
              <div className="p-3.5 rounded-xl border border-dashed border-border/70 bg-background/30 space-y-2">
                <div className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-primary" />
                  Or Add WhatsApp Group / Channel by JID:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <Input
                    placeholder="e.g. 120363123456789@g.us"
                    value={manualGroupId}
                    onChange={(e) => setManualGroupId(e.target.value)}
                    className="sm:col-span-6 text-xs font-mono h-8"
                  />
                  <Input
                    placeholder="Group Name (Optional)"
                    value={manualGroupName}
                    onChange={(e) => setManualGroupName(e.target.value)}
                    className="sm:col-span-4 text-xs h-8"
                  />
                  <Button
                    onClick={handleAddManualGroup}
                    size="sm"
                    className="sm:col-span-2 text-xs h-8 shrink-0"
                    disabled={!manualGroupId.trim()}
                  >
                    + Add
                  </Button>
                </div>
              </div>

              {/* Save Selection Button */}
              <div className="pt-2 border-t border-border/40 flex items-center justify-between">
                <span className="text-xs text-muted-foreground">
                  Selected: <strong className="text-foreground">{settings.targetGroups?.length || 0}</strong> groups
                </span>
                <Button 
                  onClick={handleSaveSettings} 
                  disabled={savingSettings}
                  size="sm" 
                  className={`gap-1.5 text-xs font-medium transition-all ${
                    savedSuccess 
                      ? "bg-emerald-600 hover:bg-emerald-500 text-white" 
                      : "bg-emerald-600/90 hover:bg-emerald-500 text-white"
                  }`}
                >
                  {savingSettings ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      Saving Groups...
                    </>
                  ) : savedSuccess ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Target Groups Saved! ✓
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Save Target Groups ({settings.targetGroups?.length || 0})
                    </>
                  )}
                </Button>
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 3: REALTIME LIVE DEALS ACROSS ALL CATEGORIES */}
      {activeTab === "curated" && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Flame className="w-4 h-4 text-amber-500" />
                  Realtime Amazon Loot Deals (All Categories)
                </h3>
                {isRealtimeFeed && (
                  <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 border-emerald-500/30 gap-1.5 py-0.5 text-[11px] font-medium">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                    </span>
                    100% Live Realtime
                  </Badge>
                )}
              </div>
              <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-2">
                <span>Directly fetched live from Amazon India with your affiliate tag ({settings.amazonTag || "tvgo-21"}).</span>
                <span className="text-[11px] text-muted-foreground/80">• Last Scraped: <strong>{lastUpdatedTime}</strong></span>
              </p>
            </div>

            {/* Search & Refresh */}
            <div className="flex items-center gap-2 w-full md:w-auto">
              <Button
                variant="outline"
                size="sm"
                disabled={refreshingRealtime}
                onClick={() => fetchCuratedDeals(true)}
                className="h-8 text-xs gap-1.5 shrink-0 border-emerald-500/30 hover:bg-emerald-500/10 hover:text-emerald-600 font-medium"
                title="Fetch Fresh Live Deals directly from Amazon Right Now"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingRealtime ? "animate-spin text-emerald-500" : ""}`} />
                {refreshingRealtime ? "Fetching Live..." : "Refresh Live Deals"}
              </Button>
              <Input
                placeholder="Search deals (e.g. Shoes, Kettle, Watch)..."
                value={dealSearch}
                onChange={(e) => setDealSearch(e.target.value)}
                className="text-xs h-8 w-full md:w-56"
              />
            </div>
          </div>

          {/* Category Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {[
              { id: "All", label: "🔥 All Loot Deals" },
              { id: "Fashion & Shoes", label: "👟 Fashion & Shoes" },
              { id: "Bags & Luggage", label: "🎒 Bags & Luggage" },
              { id: "Home & Kitchen", label: "🍳 Home & Kitchen" },
              { id: "Beauty & Grooming", label: "🧴 Grooming & Care" },
              { id: "Electronics & Audio", label: "🎧 Tech & Gadgets" },
            ].map((cat) => {
              const count = cat.id === "All" 
                ? curatedDeals.length 
                : curatedDeals.filter(d => d.category === cat.id).length
              const isActive = selectedCategory === cat.id
              return (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all flex items-center gap-2 cursor-pointer border ${
                    isActive
                      ? "bg-primary text-primary-foreground border-primary shadow-sm"
                      : "bg-background/50 hover:bg-muted text-muted-foreground hover:text-foreground border-border/50"
                  }`}
                >
                  <span>{cat.label}</span>
                  <span className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full transition-colors ${
                    isActive ? "bg-black/30 text-white shadow-sm" : "bg-muted/80 text-muted-foreground"
                  }`}>
                    {count}
                  </span>
                </button>
              )
            })}
          </div>

          {/* Deals Grid */}
          {(() => {
            const filteredDeals = curatedDeals.filter((d) => {
              const matchesCat = selectedCategory === "All" || d.category === selectedCategory
              const matchesSearch = !dealSearch.trim() || 
                d.title.toLowerCase().includes(dealSearch.toLowerCase()) || 
                d.category?.toLowerCase().includes(dealSearch.toLowerCase())
              return matchesCat && matchesSearch
            })

            return filteredDeals.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {filteredDeals.map((deal) => (
                  <Card key={deal.id} className="p-4 flex flex-col justify-between space-y-3 hover:border-primary/40 transition-all group">
                    <div className="space-y-2.5">
                      <div className="relative rounded-xl overflow-hidden bg-background/50 border border-border/40 h-44 flex items-center justify-center p-2">
                        <img 
                          src={deal.image} 
                          alt={deal.title} 
                          referrerPolicy="no-referrer" 
                          className="w-full h-full object-contain group-hover:scale-105 transition-transform duration-300" 
                        />
                        {deal.badge && (
                          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-amber-500/90 text-black font-bold text-[10px] shadow-sm flex items-center gap-1">
                            <Flame className="w-3 h-3 fill-black" /> {deal.badge}
                          </span>
                        )}
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-rose-500 text-white font-bold text-[10px] shadow-sm">
                          {deal.discountPercent}% OFF
                        </span>
                      </div>

                      <div>
                        <Badge variant="outline" className="text-[10px] mb-1 font-mono">
                          {deal.category}
                        </Badge>
                        <h4 className="text-xs font-semibold text-foreground line-clamp-2 leading-snug">
                          {deal.title}
                        </h4>
                      </div>

                      <div className="flex items-baseline gap-2">
                        <span className="text-base font-bold text-emerald-500 font-mono">{deal.price}</span>
                        <span className="text-xs text-muted-foreground line-through font-mono">{deal.originalPrice}</span>
                        <span className="text-[11px] text-amber-400 ml-auto">{deal.rating}</span>
                      </div>
                    </div>

                    <Button
                      size="sm"
                      onClick={() => {
                        setCurrentDeal(deal)
                        setCustomCaption("")
                        setActiveTab("convert")
                        toast.success(`Loaded "${deal.title.substring(0, 25)}..." into creator!`)
                      }}
                      className="w-full gap-1.5 text-xs bg-primary/10 hover:bg-primary text-primary hover:text-white border border-primary/20 transition-all font-medium"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Load & Broadcast
                    </Button>
                  </Card>
                ))}
              </div>
            ) : (
              <div className="p-12 text-center text-xs text-muted-foreground space-y-2 border border-dashed rounded-2xl">
                <ShoppingBag className="w-6 h-6 mx-auto opacity-50" />
                <p>No products found matching "{dealSearch}". Try another search or category.</p>
              </div>
            )
          })()}
        </div>
      )}

      {/* TAB 4: BROADCAST HISTORY */}
      {activeTab === "history" && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-border/40 pb-3">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Clock className="w-4 h-4 text-primary" />
                Affiliate Broadcast History
              </h3>
              <p className="text-xs text-muted-foreground">
                History of deals and offers sent to your WhatsApp groups.
              </p>
            </div>
            <Badge variant="outline" className="text-xs font-mono">
              {history.length} Deals Posted
            </Badge>
          </div>

          {history.length > 0 ? (
            <div className="space-y-3">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl border border-border/40 bg-background/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 truncate">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt="Deal"
                        className="w-12 h-12 rounded-lg object-contain bg-background border border-border/50 p-1 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-lg bg-muted/40 flex items-center justify-center shrink-0">
                        <ShoppingBag className="w-5 h-5 text-muted-foreground" />
                      </div>
                    )}
                    <div className="truncate">
                      <div className="text-xs font-semibold text-foreground truncate">{item.title}</div>
                      <div className="text-[11px] text-muted-foreground flex items-center gap-2 mt-0.5">
                        <span className="text-emerald-500 font-mono font-bold">{item.price}</span>
                        {item.original_price && <span className="line-through">{item.original_price}</span>}
                        {item.discount_percent && (
                          <span className="text-rose-400 font-bold">({item.discount_percent}% OFF)</span>
                        )}
                        <span>• {new Date(item.created_at).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {Array.isArray(item.target_groups) ? item.target_groups.length : 0} Groups Sent
                    </Badge>
                    <a
                      href={item.affiliate_url}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg border border-border/40 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                      title="Open Affiliate Link"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-12 text-center text-xs text-muted-foreground space-y-2">
              <Clock className="w-6 h-6 mx-auto opacity-50" />
              <p>No broadcast history yet. Start by converting and broadcasting your first deal!</p>
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
