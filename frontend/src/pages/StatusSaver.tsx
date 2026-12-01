import { useState, useEffect, useMemo, useRef } from "react"
import {
  EyeOff,
  Download,
  Trash2,
  RefreshCw,
  Search,
  Filter,
  Image as ImageIcon,
  Video,
  FileText,
  Clock,
  ShieldCheck,
  CheckCircle2,
  Settings2,
  HardDrive,
  Users,
  Smartphone,
  ExternalLink,
  Play,
  X,
  Sparkles,
  Maximize2,
  AlertCircle
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface WhatsAppStatusItem {
  id: number
  session_id: string
  message_id: string
  sender_jid: string
  sender_phone: string
  sender_name: string | null
  media_type: "image" | "video" | "text"
  file_path: string | null
  file_name: string | null
  mime_type: string | null
  file_size: number | null
  caption: string | null
  timestamp: number
  created_at: string
}

interface VaultStats {
  total: number
  images: number
  videos: number
  senders: number
  totalBytes: number
}

interface VaultSettings {
  session_id: string
  is_enabled: boolean
  auto_download_images: boolean
  auto_download_videos: boolean
  target_mode: "all" | "whitelist"
  whitelist_numbers: string
  incognito_mode: boolean
  auto_delete_days: number
}

export function StatusSaver() {
  const [statuses, setStatuses] = useState<WhatsAppStatusItem[]>([])
  const [stats, setStats] = useState<VaultStats>({
    total: 0,
    images: 0,
    videos: 0,
    senders: 0,
    totalBytes: 0,
  })
  const [loading, setLoading] = useState(true)
  const [sessions, setSessions] = useState<any[]>([])
  const [selectedSession, setSelectedSession] = useState<string>("all")
  const [mediaFilter, setMediaFilter] = useState<"all" | "image" | "video">("all")
  const [searchQuery, setSearchQuery] = useState("")

  // Modals
  const [previewItem, setPreviewItem] = useState<WhatsAppStatusItem | null>(null)
  const [showSettingsModal, setShowSettingsModal] = useState(false)
  const [settings, setSettings] = useState<VaultSettings>({
    session_id: "",
    is_enabled: true,
    auto_download_images: true,
    auto_download_videos: true,
    target_mode: "all",
    whitelist_numbers: "",
    incognito_mode: true,
    auto_delete_days: 7,
  })
  const [savingSettings, setSavingSettings] = useState(false)

  // Selection for bulk actions
  const [selectedIds, setSelectedIds] = useState<number[]>([])

  // Fetch Connected Sessions
  useEffect(() => {
    async function loadSessions() {
      try {
        const res = await api.get("/sessions")
        if (res.success && Array.isArray(res.data)) {
          setSessions(res.data)
        }
      } catch (err) {
        console.error("Failed to load sessions:", err)
      }
    }
    loadSessions()
  }, [])

  // Fetch Statuses & Stats
  const fetchData = async () => {
    setLoading(true)
    try {
      const q = new URLSearchParams({
        sessionId: selectedSession,
        mediaType: mediaFilter,
        search: searchQuery,
        limit: "100",
      }).toString()

      const [listRes, statsRes] = await Promise.all([
        api.get(`/status-saver/list?${q}`),
        api.get(`/status-saver/stats?sessionId=${encodeURIComponent(selectedSession)}`),
      ])

      if (listRes.success) {
        setStatuses(listRes.data?.items || [])
      }
      if (statsRes.success) {
        setStats(statsRes.data)
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to load WhatsApp statuses.")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchData()
  }, [selectedSession, mediaFilter])

  // Search debounce
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchData()
    }, 350)
    return () => clearTimeout(timer)
  }, [searchQuery])

  // Open Settings Modal & Load Session Settings
  const handleOpenSettings = async () => {
    const targetSession = selectedSession !== "all" ? selectedSession : (sessions[0]?.session_id || "default")
    try {
      const res = await api.get(`/status-saver/settings?sessionId=${encodeURIComponent(targetSession)}`)
      if (res.success && res.data) {
        setSettings(res.data)
      }
    } catch (e) {
      console.error(e)
    }
    setShowSettingsModal(true)
  }

  const handleSaveSettings = async () => {
    const targetSession = settings.session_id || (selectedSession !== "all" ? selectedSession : (sessions[0]?.session_id || "default"))
    setSavingSettings(true)
    try {
      const res = await api.post("/status-saver/settings", {
        ...settings,
        sessionId: targetSession,
      })
      if (res.success) {
        toast.success("Status Saver settings updated successfully!")
        setShowSettingsModal(false)
      } else {
        toast.error(res.message || "Failed to save settings.")
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to save settings.")
    } finally {
      setSavingSettings(false)
    }
  }

  // Delete single status
  const handleDeleteStatus = async (item: WhatsAppStatusItem) => {
    const confirmed = await modalConfirm({
      title: "Delete Status",
      message: `Are you sure you want to permanently delete this ${item.media_type} status from your vault?`,
      confirmText: "Delete",
      cancelText: "Cancel",
      type: "danger",
    })
    if (!confirmed) return

    try {
      const res = await api.delete(`/status-saver/${item.id}?sessionId=${encodeURIComponent(item.session_id)}`)
      if (res.success) {
        toast.success("Status deleted from vault.")
        setStatuses((prev) => prev.filter((s) => s.id !== item.id))
        if (previewItem?.id === item.id) setPreviewItem(null)
        api.get(`/status-saver/stats?sessionId=${encodeURIComponent(selectedSession)}`).then((r) => {
          if (r.success) setStats(r.data)
        })
      } else {
        toast.error(res.message || "Failed to delete status.")
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to delete status.")
    }
  }

  // Bulk Delete
  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return
    const confirmed = await modalConfirm({
      title: "Bulk Delete Statuses",
      message: `Are you sure you want to delete ${selectedIds.length} selected status items?`,
      confirmText: `Delete ${selectedIds.length} Items`,
      cancelText: "Cancel",
      type: "danger",
    })
    if (!confirmed) return

    try {
      const res = await api.post("/status-saver/bulk-delete", {
        ids: selectedIds,
        sessionId: selectedSession,
      })
      if (res.success) {
        toast.success(`Deleted ${res.data?.deleted || selectedIds.length} statuses.`)
        setSelectedIds([])
        fetchData()
      } else {
        toast.error(res.message || "Bulk deletion failed.")
      }
    } catch (err: any) {
      toast.error(err.message || "Bulk deletion failed.")
    }
  }

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  const toggleSelectAll = () => {
    if (selectedIds.length === statuses.length) {
      setSelectedIds([])
    } else {
      setSelectedIds(statuses.map((s) => s.id))
    }
  }

  // Format bytes
  const formatBytes = (bytes: number) => {
    if (!bytes || bytes === 0) return "0 MB"
    const k = 1024
    const sizes = ["Bytes", "KB", "MB", "GB"]
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i]
  }

  // Format date relative
  const formatRelativeTime = (timestamp: number) => {
    const diff = Math.floor(Date.now() / 1000 - timestamp)
    if (diff < 60) return "Just now"
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
    return `${Math.floor(diff / 86400)}d ago`
  }

  // Calculate 24-hour remaining time
  const getRemainingHours = (timestamp: number) => {
    const ageSeconds = Date.now() / 1000 - timestamp
    const remainingSeconds = 86400 - ageSeconds
    if (remainingSeconds <= 0) return "Expired from WA"
    const hours = Math.floor(remainingSeconds / 3600)
    const mins = Math.floor((remainingSeconds % 3600) / 60)
    return `${hours}h ${mins}m left on WA`
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6 animate-in fade-in duration-300">
      {/* Top Banner & Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-emerald-600/10 via-indigo-600/10 to-purple-600/10 border border-emerald-500/20 dark:border-emerald-500/30 rounded-2xl p-5 backdrop-blur-sm">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <EyeOff className="w-6 h-6" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              WhatsApp Status Saver
            </h1>
            <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/25 border-emerald-500/30 text-xs px-2.5 py-0.5 flex items-center gap-1.5 font-medium shadow-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
              100% Incognito Ghost Mode Active
            </Badge>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Automatically saves photos and videos from WhatsApp contacts. Senders will{" "}
            <span className="font-semibold text-emerald-600 dark:text-emerald-400">never see your name</span> in their
            viewed status list.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={fetchData}
            disabled={loading}
            className="rounded-xl border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`w-4 h-4 mr-2 ${loading ? "animate-spin text-emerald-500" : ""}`} />
            Refresh
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={handleOpenSettings}
            className="rounded-xl border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Settings2 className="w-4 h-4 mr-2 text-indigo-500" />
            Saver Settings
          </Button>

          {selectedIds.length > 0 && (
            <Button
              variant="destructive"
              size="sm"
              onClick={handleBulkDelete}
              className="rounded-xl shadow-sm animate-in zoom-in-95"
            >
              <Trash2 className="w-4 h-4 mr-1.5" />
              Delete ({selectedIds.length})
            </Button>
          )}
        </div>
      </div>

      {/* Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/60 backdrop-blur-md shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Saved</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">{stats.total}</p>
            </div>
            <div className="p-3 rounded-2xl bg-indigo-500/10 text-indigo-500">
              <Sparkles className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/60 backdrop-blur-md shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Photos</p>
              <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">{stats.images}</p>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-500/10 text-emerald-500">
              <ImageIcon className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/60 backdrop-blur-md shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Videos</p>
              <p className="text-2xl font-bold text-purple-600 dark:text-purple-400 mt-1">{stats.videos}</p>
            </div>
            <div className="p-3 rounded-2xl bg-purple-500/10 text-purple-500">
              <Video className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>

        <Card className="border-slate-200/80 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/60 backdrop-blur-md shadow-sm">
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Vault Disk Space</p>
              <p className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">
                {formatBytes(stats.totalBytes)}
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-amber-500/10 text-amber-500">
              <HardDrive className="w-5 h-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Control Bar: Filters, Sessions & Search */}
      <div className="bg-white/80 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800/80 rounded-2xl p-4 shadow-sm backdrop-blur-md flex flex-col md:flex-row items-center justify-between gap-4">
        {/* Session Selector & Media Tabs */}
        <div className="flex items-center gap-3 w-full md:w-auto flex-wrap">
          {sessions.length > 0 && (
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-slate-400" />
              <select
                value={selectedSession}
                onChange={(e) => setSelectedSession(e.target.value)}
                className="bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl px-3 py-1.5 text-xs font-medium focus:ring-2 focus:ring-emerald-500 outline-none"
              >
                <option value="all">All Sessions</option>
                {sessions.map((s) => (
                  <option key={s.session_id} value={s.session_id}>
                    {s.session_id} {s.user?.name ? `(${s.user.name})` : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Filter Pills */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
            <button
              onClick={() => setMediaFilter("all")}
              className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all ${
                mediaFilter === "all"
                  ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-sm"
                  : "text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              All
            </button>
            <button
              onClick={() => setMediaFilter("image")}
              className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                mediaFilter === "image"
                  ? "bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-400 shadow-sm"
                  : "text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              Photos
            </button>
            <button
              onClick={() => setMediaFilter("video")}
              className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                mediaFilter === "video"
                  ? "bg-white dark:bg-slate-700 text-purple-600 dark:text-purple-400 shadow-sm"
                  : "text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              Videos
            </button>
          </div>
        </div>

        {/* Search & Select All */}
        <div className="flex items-center gap-3 w-full md:w-auto">
          {statuses.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleSelectAll}
              className="text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
            >
              {selectedIds.length === statuses.length ? "Deselect All" : "Select All"}
            </Button>
          )}

          <div className="relative w-full md:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search contact, phone or caption..."
              className="pl-9 pr-3 py-1.5 h-9 rounded-xl text-xs bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Media Grid */}
      {loading ? (
        <div className="flex flex-col items-center justify-center py-24 space-y-4">
          <div className="relative">
            <div className="w-14 h-14 rounded-full border-4 border-emerald-500/20 border-t-emerald-500 animate-spin"></div>
            <EyeOff className="w-6 h-6 text-emerald-500 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" />
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">Loading saved statuses from Incognito Vault...</p>
        </div>
      ) : statuses.length === 0 ? (
        <Card className="border-dashed border-2 border-slate-200 dark:border-slate-800 bg-transparent py-16 text-center">
          <CardContent className="space-y-3">
            <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center mx-auto">
              <EyeOff className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 dark:text-slate-200">No Statuses Found</h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {searchQuery
                ? "No statuses match your search criteria."
                : "When your WhatsApp contacts post stories/statuses, their photos and videos will automatically download and show up here in 100% ghost mode."}
            </p>
            <div className="pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenSettings}
                className="rounded-xl border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
              >
                <Settings2 className="w-4 h-4 mr-2" />
                Check Auto-Saver Settings
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
          {statuses.map((item) => {
            const isSelected = selectedIds.includes(item.id)
            const remainingWaTime = getRemainingHours(item.timestamp)
            const isExpiredOnWa = remainingWaTime.includes("Expired")
            const fileUrl = item.file_path ? `/${item.file_path}` : null

            return (
              <div
                key={item.id}
                className={`group relative flex flex-col bg-white dark:bg-slate-900 border rounded-2xl overflow-hidden transition-all duration-200 hover:shadow-lg ${
                  isSelected
                    ? "border-emerald-500 ring-2 ring-emerald-500/30 dark:ring-emerald-500/30"
                    : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700"
                }`}
              >
                {/* Checkbox Select Overlay */}
                <button
                  onClick={() => toggleSelect(item.id)}
                  className={`absolute top-3 left-3 z-20 w-6 h-6 rounded-lg flex items-center justify-center transition-all ${
                    isSelected
                      ? "bg-emerald-500 text-white shadow-md"
                      : "bg-black/40 text-transparent hover:text-white/80 backdrop-blur-md opacity-0 group-hover:opacity-100"
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                </button>

                {/* Media Type & WA Badge */}
                <div className="absolute top-3 right-3 z-20 flex items-center gap-1.5">
                  <Badge
                    className={`text-[10px] font-semibold px-2 py-0.5 backdrop-blur-md border-0 shadow-md ${
                      item.media_type === "video"
                        ? "bg-purple-600/90 text-white"
                        : item.media_type === "image"
                        ? "bg-emerald-600/90 text-white"
                        : "bg-blue-600/90 text-white"
                    }`}
                  >
                    {item.media_type === "video" ? (
                      <span className="flex items-center gap-1">
                        <Video className="w-3 h-3" /> Video
                      </span>
                    ) : (
                      <span className="flex items-center gap-1">
                        <ImageIcon className="w-3 h-3" /> Photo
                      </span>
                    )}
                  </Badge>
                </div>

                {/* Media Preview Box */}
                <div
                  onClick={() => setPreviewItem(item)}
                  className="relative aspect-[4/5] bg-slate-950 flex items-center justify-center cursor-pointer overflow-hidden group/media"
                >
                  {item.media_type === "image" && fileUrl ? (
                    <img
                      src={fileUrl}
                      alt={item.caption || "WhatsApp Status"}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover/media:scale-105"
                      loading="lazy"
                    />
                  ) : item.media_type === "video" && fileUrl ? (
                    <div className="relative w-full h-full flex items-center justify-center bg-slate-900">
                      <video src={fileUrl} className="w-full h-full object-cover" muted preload="metadata" />
                      <div className="absolute inset-0 bg-black/30 flex items-center justify-center group-hover/media:bg-black/10 transition-colors">
                        <div className="w-12 h-12 rounded-full bg-white/90 text-slate-900 flex items-center justify-center shadow-lg group-hover/media:scale-110 transition-transform">
                          <Play className="w-5 h-5 fill-current ml-0.5" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-6 text-center text-slate-200 bg-gradient-to-br from-indigo-900 to-purple-900 w-full h-full flex flex-col justify-center">
                      <p className="text-sm font-medium line-clamp-6 italic">"{item.caption}"</p>
                    </div>
                  )}

                  {/* Hover Overlay Icon */}
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/media:opacity-100 transition-opacity flex items-end p-3 pointer-events-none">
                    <span className="text-xs font-semibold text-white flex items-center gap-1 drop-shadow-md">
                      <Maximize2 className="w-3.5 h-3.5" /> Click to view
                    </span>
                  </div>
                </div>

                {/* Card Content & Details */}
                <div className="p-3.5 flex-1 flex flex-col justify-between space-y-2.5">
                  {/* Sender & Time */}
                  <div>
                    <div className="flex items-start justify-between gap-1">
                      <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {item.sender_name || item.sender_phone}
                      </h4>
                      <span className="text-[11px] font-medium text-slate-400 shrink-0">
                        {formatRelativeTime(item.timestamp)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                      +{item.sender_phone}
                    </p>
                  </div>

                  {/* Caption preview if available */}
                  {item.caption && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 italic bg-slate-50 dark:bg-slate-800/40 p-1.5 rounded-lg border border-slate-100 dark:border-slate-800">
                      "{item.caption}"
                    </p>
                  )}

                  {/* Footer Stats & Actions */}
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs">
                    <div className="flex flex-col">
                      <span
                        className={`text-[10px] font-semibold ${
                          isExpiredOnWa ? "text-amber-500" : "text-emerald-500"
                        }`}
                      >
                        {remainingWaTime}
                      </span>
                      {item.file_size && (
                        <span className="text-[10px] text-slate-400">{formatBytes(item.file_size)}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {fileUrl && (
                        <a
                          href={fileUrl}
                          download={item.file_name || `status_${item.sender_phone}`}
                          target="_blank"
                          rel="noreferrer"
                          title="Download to device"
                          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-emerald-500 transition-colors"
                        >
                          <Download className="w-4 h-4" />
                        </a>
                      )}

                      <button
                        onClick={() => handleDeleteStatus(item)}
                        title="Delete status"
                        className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 text-slate-400 hover:text-red-500 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Fullscreen Preview Lightbox Modal */}
      {previewItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md animate-in fade-in duration-200">
          <div className="relative w-full max-w-4xl max-h-[92vh] flex flex-col bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between p-4 px-6 border-b border-slate-800/80 bg-slate-900/90 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-emerald-500 to-indigo-500 flex items-center justify-center text-white font-bold text-sm">
                  {(previewItem.sender_name || previewItem.sender_phone).charAt(0).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    {previewItem.sender_name || previewItem.sender_phone}
                    <Badge className="bg-emerald-500/20 text-emerald-400 text-[10px] font-normal border-0">
                      Ghost Mode (Unseen)
                    </Badge>
                  </h3>
                  <p className="text-xs text-slate-400 font-mono">
                    +{previewItem.sender_phone} • {new Date(previewItem.timestamp * 1000).toLocaleString()}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {previewItem.file_path && (
                  <a
                    href={`/${previewItem.file_path}`}
                    download={previewItem.file_name || "status"}
                    target="_blank"
                    rel="noreferrer"
                    className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors flex items-center gap-1.5 text-xs font-semibold"
                  >
                    <Download className="w-4 h-4 text-emerald-400" />
                    Download
                  </a>
                )}
                <button
                  onClick={() => setPreviewItem(null)}
                  className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-white transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Media Body */}
            <div className="flex-1 overflow-auto bg-black flex items-center justify-center p-2 min-h-[350px]">
              {previewItem.media_type === "image" && previewItem.file_path ? (
                <img
                  src={`/${previewItem.file_path}`}
                  alt={previewItem.caption || "WhatsApp Status"}
                  className="max-h-[70vh] w-auto max-w-full object-contain rounded-lg"
                />
              ) : previewItem.media_type === "video" && previewItem.file_path ? (
                <video
                  src={`/${previewItem.file_path}`}
                  controls
                  autoPlay
                  className="max-h-[70vh] w-auto max-w-full rounded-lg outline-none"
                />
              ) : (
                <div className="p-8 max-w-lg text-center text-white text-lg font-medium leading-relaxed italic">
                  "{previewItem.caption}"
                </div>
              )}
            </div>

            {/* Footer Caption */}
            {previewItem.caption && (
              <div className="p-4 px-6 bg-slate-900 border-t border-slate-800 shrink-0">
                <p className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-1">Status Caption:</p>
                <p className="text-sm text-slate-200">{previewItem.caption}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-lg max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between p-5 px-6 border-b border-slate-200 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                  <Settings2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">Status Saver Settings</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">Configure auto-download & privacy policies</p>
                </div>
              </div>
              <button
                onClick={() => setShowSettingsModal(false)}
                className="p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 overflow-y-auto space-y-5 flex-1 text-sm">
              {/* Master Toggle */}
              <div className="flex items-center justify-between p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-slate-100">Auto-Save WhatsApp Statuses</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Automatically catch stories when contacts post them
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.is_enabled}
                  onChange={(e) => setSettings({ ...settings, is_enabled: e.target.checked })}
                  className="w-5 h-5 rounded text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                />
              </div>

              {/* Media Types */}
              <div className="space-y-3">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Media Types To Download</p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                    <input
                      type="checkbox"
                      checked={settings.auto_download_images}
                      onChange={(e) => setSettings({ ...settings, auto_download_images: e.target.checked })}
                      className="w-4 h-4 text-emerald-600 focus:ring-emerald-500 rounded"
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4 text-emerald-500" /> Photos / Images
                    </span>
                  </label>

                  <label className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                    <input
                      type="checkbox"
                      checked={settings.auto_download_videos}
                      onChange={(e) => setSettings({ ...settings, auto_download_videos: e.target.checked })}
                      className="w-4 h-4 text-purple-600 focus:ring-purple-500 rounded"
                    />
                    <span className="font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Video className="w-4 h-4 text-purple-500" /> Videos
                    </span>
                  </label>
                </div>
              </div>

              {/* Incognito View Guarantee */}
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-950 dark:text-emerald-200 flex items-start gap-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-bold text-emerald-700 dark:text-emerald-300">Ghost Mode Guaranteed</p>
                  <p className="text-emerald-800/90 dark:text-emerald-300/80">
                    Status downloads and viewing never send WhatsApp read receipts. The sender will never see you in
                    their viewed list.
                  </p>
                </div>
              </div>

              {/* Target Mode */}
              <div className="space-y-3">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Target Contacts</p>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, target_mode: "all" })}
                    className={`p-3 rounded-xl border text-xs font-semibold text-center transition-all ${
                      settings.target_mode === "all"
                        ? "border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300"
                        : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    All Saved Contacts
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettings({ ...settings, target_mode: "whitelist" })}
                    className={`p-3 rounded-xl border text-xs font-semibold text-center transition-all ${
                      settings.target_mode === "whitelist"
                        ? "border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300"
                        : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    Specific Numbers Only
                  </button>
                </div>

                {settings.target_mode === "whitelist" && (
                  <div className="space-y-1.5 pt-1">
                    <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Comma-separated phone numbers to save:
                    </label>
                    <Input
                      value={settings.whitelist_numbers || ""}
                      onChange={(e) => setSettings({ ...settings, whitelist_numbers: e.target.value })}
                      placeholder="e.g. 919876543210, 918765432109"
                      className="rounded-xl text-xs"
                    />
                    <p className="text-[11px] text-slate-400">Only statuses from these numbers will be saved.</p>
                  </div>
                )}
              </div>

              {/* Auto Cleanup Period */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Vault Storage Retention</p>
                <select
                  value={settings.auto_delete_days}
                  onChange={(e) => setSettings({ ...settings, auto_delete_days: Number(e.target.value) })}
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-xl px-3 py-2 text-xs font-medium focus:ring-2 focus:ring-emerald-500 outline-none"
                >
                  <option value={3}>Auto-delete after 3 days</option>
                  <option value={7}>Auto-delete after 7 days (Recommended)</option>
                  <option value={15}>Auto-delete after 15 days</option>
                  <option value={30}>Auto-delete after 30 days</option>
                  <option value={0}>Keep Forever (Never auto-delete)</option>
                </select>
                <p className="text-[11px] text-slate-400">
                  Prevents your server disk from filling up over months of status downloading.
                </p>
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 px-6 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5 bg-slate-50 dark:bg-slate-900/50 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowSettingsModal(false)}
                className="rounded-xl"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleSaveSettings}
                disabled={savingSettings}
                className="bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-md"
              >
                {savingSettings ? "Saving..." : "Save Settings"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
