import { useState, useEffect, useRef } from "react"
import {
  Brain,
  FileText,
  UploadCloud,
  Search,
  CheckCircle2,
  Trash2,
  RotateCw,
  GraduationCap,
  Radio,
  Sliders,
  AlertTriangle,
  FileCheck,
  Layers,
  ChevronRight,
  ExternalLink,
  Plus,
  X,
  Sparkles,
  RefreshCw,
  Cpu,
  BookOpen,
  FolderOpen,
  Coins,
  ClipboardList,
  Check,
  Send,
  ToggleLeft,
  ToggleRight,
  Shield,
  ShieldCheck,
  User as UserIcon,
  Lightbulb,
  Filter
} from "lucide-react"
import { api } from "@/lib/api"
import { isUserAdmin, getAuthUser } from "@/lib/auth"
import { modalConfirm, modalAlert } from "@/components/ui/modal-alert"

interface DocumentItem {
  id: number | string
  title?: string
  original_filename?: string
  file_path?: string
  file_size?: number
  total_pages?: number
  total_chunks?: number
  status?: "indexed" | "processing" | "failed" | string
  doc_type?: "pdf" | "pib" | "nsou" | string
  is_admin_accessible?: number | boolean
  source_url?: string | null
  uploader_name?: string | null
  uploader_role?: string | null
  user_id?: number | string | null
  created_at?: string
  error_message?: string
}

interface SearchResult {
  documentTitle?: string
  pageNumber?: number
  content: string
  score: number
}

// Clean document title formatter from filename
function formatDocumentTitle(filename?: string): string {
  if (!filename) return ""
  let name = filename.replace(/\.[^/.]+$/, "")
  name = name.replace(/[_-]\d{8}[_-]\d{6}[_-][a-f0-9]+/gi, "")
  name = name.replace(/[_-]?\d{10,13}[_-][a-f0-9]{4,12}/gi, "")
  name = name.replace(/[_-][a-f0-9]{6,16}$/gi, "")
  name = name.replace(/[_-]\d{8}(?:[_-]\d{4,6})?$/gi, "")
  name = name.replace(/\(\d+\)/g, "").replace(/[_-]copy\b/gi, "")
  name = name.replace(/[_\-.]+/g, " ").trim()
  return name.replace(/\b\w/g, (char) => char.toUpperCase())
}

function formatKolkataDate(val?: string | number | Date | null): string {
  if (!val) return ""
  const d = new Date(val)
  if (isNaN(d.getTime())) return ""
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
    }).format(d)
  } catch {
    return d.toLocaleDateString()
  }
}

export function KnowledgeBase() {
  const isAdmin = isUserAdmin()
  const currentUser = getAuthUser()

  // Documents & Stats
  const [documents, setDocuments] = useState<DocumentItem[]>([])
  const [loadingDocs, setLoadingDocs] = useState(false)
  const [docTypeFilter, setDocTypeFilter] = useState<"all" | "pdf" | "pib" | "nsou">("all")
  const [tableFilter, setTableFilter] = useState("")

  // Test Semantic Search
  const [searchQuery, setSearchQuery] = useState("")
  const [searching, setSearching] = useState(false)
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [searchError, setSearchError] = useState<string | null>(null)

  // Upload Modal State
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [uploadFile, setUploadFile] = useState<File | null>(null)
  const [noticeTitle, setNoticeTitle] = useState("")
  const [extractionEngine, setExtractionEngine] = useState("gemini")
  const [uploadBatchSize, setUploadBatchSize] = useState("2")
  const [broadcastJobAlert, setBroadcastJobAlert] = useState(true)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Re-Index Modal State
  const [reindexModalOpen, setReindexModalOpen] = useState(false)
  const [reindexDoc, setReindexDoc] = useState<DocumentItem | null>(null)
  const [reindexEngine, setReindexEngine] = useState("gemini")
  const [reindexBatchSize, setReindexBatchSize] = useState("2")
  const [reindexing, setReindexing] = useState(false)

  // Auto-Sync States
  const [syncingNsou, setSyncingNsou] = useState(false)
  const [syncingPib, setSyncingPib] = useState(false)

  // Toast Notification
  const [toastMsg, setToastMsg] = useState<{ type: "success" | "error" | "info" | "warning"; text: string } | null>(null)
  const showToast = (type: "success" | "error" | "info" | "warning", text: string) => {
    setToastMsg({ type, text })
    setTimeout(() => setToastMsg(null), 4000)
  }

  // Polling ref for background processing
  const pollingRef = useRef<any>(null)

  // Load Documents from API
  const loadDocuments = async () => {
    setLoadingDocs(true)
    try {
      const url =
        docTypeFilter === "all"
          ? "/knowledge-base/documents"
          : `/knowledge-base/documents?doc_type=${docTypeFilter}`
      const res = await api.get(url)
      const list = res.data?.documents || res.data || []
      setDocuments(list)

      // Auto-poll if any document is currently in 'processing' status
      if (pollingRef.current) clearTimeout(pollingRef.current)
      const hasProcessing = list.some((d: DocumentItem) => d.status === "processing")
      if (hasProcessing) {
        pollingRef.current = setTimeout(loadDocuments, 2500)
      }
    } catch (err: any) {
      console.warn("Failed to load documents:", err.message)
    } finally {
      setLoadingDocs(false)
    }
  }

  useEffect(() => {
    loadDocuments()
    return () => {
      if (pollingRef.current) clearTimeout(pollingRef.current)
    }
  }, [docTypeFilter])

  // Compute live stats
  const totalDocs = documents.length
  const totalPages = documents.reduce((acc, d) => acc + (d.total_pages || 1), 0)
  const totalChunks = documents.reduce((acc, d) => acc + (d.total_chunks || 0), 0)

  // Filter repository table rows in-memory
  const filteredDocs = documents.filter((doc) => {
    const term = tableFilter.toLowerCase().trim()
    if (!term) return true
    const titleMatch = (doc.title || "").toLowerCase().includes(term)
    const fileMatch = (doc.original_filename || "").toLowerCase().includes(term)
    return titleMatch || fileMatch
  })

  // Handle Drag & Drop / File Select
  const onFileChange = (file: File | null) => {
    if (!file) return
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
      showToast("warning", "Please select a valid PDF file.")
      return
    }
    setUploadFile(file)
    if (!noticeTitle.trim()) {
      setNoticeTitle(formatDocumentTitle(file.name))
    }
  }

  // Submit Upload
  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!uploadFile) {
      showToast("warning", "Please select a PDF file.")
      return
    }

    setUploading(true)
    try {
      const formData = new FormData()
      formData.append("file", uploadFile)
      formData.append("title", noticeTitle.trim())
      formData.append("engine", extractionEngine)
      formData.append("batch_size", uploadBatchSize)
      if (isAdmin) {
        formData.append("broadcast_alert", broadcastJobAlert ? "true" : "false")
      }

      await api.postForm("/knowledge-base/upload", formData)

      setUploadModalOpen(false)
      setUploadFile(null)
      setNoticeTitle("")
      showToast("success", "Document uploaded! Processing with Gemini Document AI in background.")
      loadDocuments()
    } catch (err: any) {
      modalAlert({
        title: "Upload Failed",
        message: err.message || "Failed to upload document",
        type: "danger",
      })
    } finally {
      setUploading(false)
    }
  }

  // Open Re-Index Modal
  const openReindex = (doc: DocumentItem) => {
    setReindexDoc(doc)
    setReindexEngine("gemini")
    setReindexBatchSize("2")
    setReindexModalOpen(true)
  }

  // Submit Re-Index
  const handleReindexSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!reindexDoc) return

    setReindexing(true)
    try {
      await api.post(`/knowledge-base/documents/${reindexDoc.id}/reindex`, {
        engine: reindexEngine,
        batch_size: parseInt(reindexBatchSize, 10) || 2,
      })
      setReindexModalOpen(false)
      showToast("success", `Re-indexing started with ${reindexBatchSize}-page batching!`)
      loadDocuments()
    } catch (err: any) {
      modalAlert({
        title: "Re-index Error",
        message: err.message || "Failed to start re-indexing",
        type: "danger",
      })
    } finally {
      setReindexing(false)
    }
  }

  // Delete Document
  const handleDeleteDoc = async (doc: DocumentItem) => {
    const title = doc.title || doc.original_filename || "this document"
    const confirmed = await modalConfirm({
      title: "Delete Document",
      message: `Are you sure you want to delete "${title}"? All associated vector chunks and embeddings will be permanently removed.`,
      type: "danger",
      confirmText: "Delete Document",
    })
    if (!confirmed) return

    try {
      await api.delete(`/knowledge-base/documents/${doc.id}`)
      showToast("success", "Document deleted successfully!")
      loadDocuments()
    } catch (err: any) {
      modalAlert({
        title: "Delete Failed",
        message: err.message || "Failed to delete document",
        type: "danger",
      })
    }
  }

  // Toggle Admin Access for User Document (Admin Only)
  const handleToggleAdminAccess = async (docId: number | string) => {
    try {
      const res = await api.patch(`/knowledge-base/documents/${docId}/toggle-admin-access`)
      showToast("success", res.message || "Access updated successfully!")
      loadDocuments()
    } catch (err: any) {
      showToast("error", err.message || "Error updating access")
    }
  }

  // Sync NSOU Notices
  const handleSyncNsou = async () => {
    setSyncingNsou(true)
    showToast("info", "Connecting to NSOU portal and fetching latest notices & PDFs...")
    try {
      const res = await api.post("/knowledge-base/nsou/sync", { limit: 8, category: "all" })
      const newCount = res.data?.newIndexed || 0
      const skipped = res.data?.skipped || 0
      showToast(
        "success",
        `NSOU Sync Completed: ${newCount} new notices indexed, ${skipped} already up to date.`
      )
      loadDocuments()
    } catch (err: any) {
      modalAlert({
        title: "NSOU Sync Error",
        message: err.message || "Failed to sync NSOU notices",
        type: "danger",
      })
    } finally {
      setSyncingNsou(false)
    }
  }

  // Sync PIB News
  const handleSyncPib = async () => {
    setSyncingPib(true)
    showToast("info", "Connecting to PIB servers and fetching latest press releases...")
    try {
      const res = await api.post("/knowledge-base/pib/sync", { limit: 20, languages: ["en"] })
      const newCount = res.data?.newIndexed || 0
      const skipped = res.data?.skipped || 0
      showToast(
        "success",
        `PIB Sync Completed: ${newCount} new articles indexed, ${skipped} already up to date.`
      )
      loadDocuments()
    } catch (err: any) {
      modalAlert({
        title: "PIB Sync Error",
        message: err.message || "Failed to sync PIB press releases",
        type: "danger",
      })
    } finally {
      setSyncingPib(false)
    }
  }

  // Handle Semantic Vector Search
  const handleTestSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const query = searchQuery.trim()
    if (!query) return

    setSearching(true)
    setSearchError(null)
    setSearchResults([])

    try {
      const res = await api.post("/knowledge-base/test-search", {
        query,
        limit: 5,
        threshold: 0.4,
      })
      const list = res.data?.results || res.data || []
      setSearchResults(list)
      if (list.length === 0) {
        setSearchError("No matching clauses found above threshold (40%). Try uploading relevant notices or rephrasing your search.")
      }
    } catch (err: any) {
      setSearchError(err.message || "Semantic search failed")
    } finally {
      setSearching(false)
    }
  }

  const setQuickSearch = (text: string) => {
    setSearchQuery(text)
    // Trigger immediate search
    setSearching(true)
    setSearchError(null)
    setSearchResults([])

    api
      .post("/knowledge-base/test-search", {
        query: text,
        limit: 5,
        threshold: 0.4,
      })
      .then((res) => {
        const list = res.data?.results || res.data || []
        setSearchResults(list)
        if (list.length === 0) {
          setSearchError("No matching clauses found above threshold (40%). Try uploading relevant notices or rephrasing your search.")
        }
      })
      .catch((err) => {
        setSearchError(err.message || "Semantic search failed")
      })
      .finally(() => {
        setSearching(false)
      })
  }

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
              : toastMsg.type === "warning"
              ? "bg-amber-500/15 border-amber-500/30 text-amber-400"
              : "bg-sky-500/15 border-sky-500/30 text-sky-400"
          }`}
        >
          <span>{toastMsg.text}</span>
          <button onClick={() => setToastMsg(null)} className="ml-2 opacity-70 hover:opacity-100">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Glass Area matching views/knowledge-base.html */}
      <div className="p-4 md:p-5 rounded-2xl bg-card border border-border/60 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading flex items-center gap-2">
              <Brain className="w-6 h-6 text-rose-500" />
              <span>Knowledge Base & Vector RAG</span>
            </h1>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {isAdmin ? (
              <>
                High-Precision Semantic Retrieval powered by Google{" "}
                <code className="font-mono text-rose-400 bg-rose-500/10 px-1 py-0.5 rounded text-[11px]">
                  gemini-embedding-2
                </code>{" "}
                & Multimodal Document AI
              </>
            ) : (
              "Upload your custom PDF documents & circulars for AI-powered auto-replies using your personal Google Gemini API key."
            )}
          </p>
        </div>

        {/* Header Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && (
            <>
              <button
                onClick={handleSyncNsou}
                disabled={syncingNsou}
                className="h-9 px-3.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                title="Sync Latest NSOU Admission & Exam Notices"
              >
                <GraduationCap className={`w-3.5 h-3.5 ${syncingNsou ? "animate-spin" : ""}`} />
                <span>{syncingNsou ? "Syncing NSOU..." : "Sync NSOU Notices"}</span>
              </button>

              <button
                onClick={handleSyncPib}
                disabled={syncingPib}
                className="h-9 px-3.5 rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-400 hover:bg-sky-500/20 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                title="Sync Latest PIB News Releases"
              >
                <Radio className={`w-3.5 h-3.5 ${syncingPib ? "animate-spin" : ""}`} />
                <span>{syncingPib ? "Syncing PIB (20)..." : "Sync PIB News"}</span>
              </button>
            </>
          )}

          <button
            onClick={() => setUploadModalOpen(true)}
            className="h-9 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
          >
            <UploadCloud className="w-4 h-4" />
            <span>Upload PDF Notice</span>
          </button>
        </div>
      </div>

      {/* Compact 4-Card Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Documents */}
        <div className="p-3.5 rounded-2xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Documents
            </span>
            <div className="text-2xl font-black text-primary font-heading mt-0.5">
              {totalDocs.toLocaleString()}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 border border-primary/20">
            <FileText className="w-5 h-5" />
          </div>
        </div>

        {/* Pages Indexed */}
        <div className="p-3.5 rounded-2xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Pages Indexed
            </span>
            <div className="text-2xl font-black text-emerald-400 font-heading mt-0.5">
              {totalPages.toLocaleString()}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/20">
            <BookOpen className="w-5 h-5" />
          </div>
        </div>

        {/* Vector Chunks */}
        <div className="p-3.5 rounded-2xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Vector Chunks
            </span>
            <div className="text-2xl font-black text-sky-400 font-heading mt-0.5">
              {totalChunks.toLocaleString()}
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-400 flex items-center justify-center shrink-0 border border-sky-500/20">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        {/* Embedding Model */}
        <div className="p-3.5 rounded-2xl bg-card border border-border/60 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block">
              Embedding Model
            </span>
            <div className="font-mono text-amber-400 font-bold text-xs mt-1.5 truncate max-w-[130px]">
              gemini-embedding-2
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/20">
            <Cpu className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Main Workspace (7 cols Documents Table + 5 cols Test Semantic Search) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Knowledge Repository Table (7 cols) */}
        <div className="lg:col-span-7 space-y-3">
          <div className="rounded-2xl bg-card border border-border/60 shadow-sm p-4 space-y-3">
            {/* Table Header: Category Pills & Refresh */}
            <div className="flex flex-wrap justify-between align-items-center gap-2 pb-2 border-b border-border/40">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-primary" />
                <span>Knowledge Repository</span>
              </h2>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Doc type filter buttons */}
                <div className="flex items-center rounded-xl bg-muted/60 p-0.5 border border-border/40 text-xs">
                  <button
                    onClick={() => setDocTypeFilter("all")}
                    className={`px-2.5 py-1 rounded-lg font-semibold transition-all ${
                      docTypeFilter === "all"
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    All
                  </button>
                  <button
                    onClick={() => setDocTypeFilter("pdf")}
                    className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition-all ${
                      docTypeFilter === "pdf"
                        ? "bg-primary text-primary-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <FileText className="w-3 h-3 text-rose-400" />
                    <span>PDFs</span>
                  </button>
                  {isAdmin && (
                    <>
                      <button
                        onClick={() => setDocTypeFilter("pib")}
                        className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition-all ${
                          docTypeFilter === "pib"
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Radio className="w-3 h-3 text-sky-400" />
                        <span>PIB</span>
                      </button>
                      <button
                        onClick={() => setDocTypeFilter("nsou")}
                        className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition-all ${
                          docTypeFilter === "nsou"
                            ? "bg-primary text-primary-foreground shadow-xs"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <GraduationCap className="w-3 h-3 text-amber-400" />
                        <span>NSOU</span>
                      </button>
                    </>
                  )}
                </div>

                <button
                  onClick={loadDocuments}
                  disabled={loadingDocs}
                  className="p-1.5 rounded-lg border border-border/40 hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors"
                  title="Refresh Repository"
                >
                  <RotateCw className={`w-3.5 h-3.5 ${loadingDocs ? "animate-spin text-primary" : ""}`} />
                </button>
              </div>
            </div>

            {/* Quick Filter Input */}
            <div className="relative">
              <Filter className="w-3.5 h-3.5 absolute left-3 top-2.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Filter documents by title or filename..."
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                className="w-full h-8 pl-9 pr-3 rounded-xl bg-background border border-border/60 text-xs focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
              />
            </div>

            {/* Documents Table */}
            <div className="overflow-x-auto max-h-[500px] overflow-y-auto rounded-xl border border-border/40">
              <table className="w-full text-xs text-left">
                <thead className="bg-muted/50 border-b border-border/40 text-muted-foreground font-semibold uppercase text-[10px] sticky top-0 z-10 backdrop-blur">
                  <tr>
                    <th className="py-2.5 px-3">Notice / Document</th>
                    <th className="py-2.5 px-2 text-center">Pages</th>
                    <th className="py-2.5 px-2 text-center">Chunks</th>
                    <th className="py-2.5 px-2 text-center">Status</th>
                    <th className="py-2.5 px-2">Date</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/20">
                  {loadingDocs && documents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-10 text-muted-foreground">
                        <RotateCw className="w-5 h-5 animate-spin mx-auto text-primary mb-2" />
                        <span>Loading documents...</span>
                      </td>
                    </tr>
                  ) : filteredDocs.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="text-center py-10 text-muted-foreground">
                        <span>No documents found matching your filter.</span>
                      </td>
                    </tr>
                  ) : (
                    filteredDocs.map((doc) => {
                      const isPib =
                        doc.doc_type === "pib" ||
                        (doc.original_filename && doc.original_filename.startsWith("PIB-PRID-")) ||
                        doc.file_path === "PIB_SOURCE"
                      const isNsou = doc.doc_type === "nsou" || (doc.title && doc.title.includes("[NSOU"))

                      let fileUrl = doc.source_url || null
                      if (!fileUrl) {
                        if (isPib && doc.file_path && doc.file_path.startsWith("http")) {
                          fileUrl = doc.file_path
                        } else if (doc.file_path) {
                          fileUrl = doc.file_path.startsWith("/") ? doc.file_path : "/" + doc.file_path
                        }
                      }

                      // Admin access toggle state
                      const isSelfOrAdminDoc =
                        doc.uploader_role === "admin" ||
                        !doc.user_id ||
                        (currentUser && doc.user_id === currentUser.id)
                      const isAccessible =
                        doc.is_admin_accessible === 1 || (isSelfOrAdminDoc && doc.is_admin_accessible !== 0)

                      return (
                        <tr key={doc.id} className="hover:bg-muted/30 transition-colors">
                          {/* Title / Filename / Uploader */}
                          <td className="py-2.5 px-3 max-w-[220px]">
                            <div className="flex items-center gap-1.5 overflow-hidden">
                              {/* Type Badge */}
                              {isNsou ? (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-mono bg-amber-500/10 text-amber-400 border border-amber-500/20 shrink-0">
                                  NSOU
                                </span>
                              ) : isPib ? (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-mono bg-sky-500/10 text-sky-400 border border-sky-500/20 shrink-0">
                                  PIB
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.2 rounded text-[9px] font-mono bg-rose-500/10 text-rose-400 border border-rose-500/20 shrink-0">
                                  PDF
                                </span>
                              )}

                              {fileUrl ? (
                                <a
                                  href={fileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-semibold text-foreground hover:text-primary transition-colors truncate"
                                  title={doc.title}
                                >
                                  {doc.title || "Untitled"}
                                </a>
                              ) : (
                                <span className="font-semibold text-foreground truncate" title={doc.title}>
                                  {doc.title || "Untitled"}
                                </span>
                              )}
                            </div>

                            <div className="text-[10px] text-muted-foreground font-mono truncate mt-0.5 flex items-center gap-1">
                              {isAdmin && doc.uploader_name && (
                                <span
                                  className={`px-1 py-0 rounded text-[8px] font-sans ${
                                    doc.uploader_role === "admin"
                                      ? "bg-emerald-500/20 text-emerald-400"
                                      : "bg-muted text-muted-foreground"
                                  }`}
                                >
                                  {doc.uploader_name}
                                </span>
                              )}
                              <span className="truncate">{doc.original_filename || ""}</span>
                            </div>
                          </td>

                          {/* Pages */}
                          <td className="py-2.5 px-2 text-center font-mono">
                            <span className="px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground border border-border/30">
                              {doc.total_pages || 1}
                            </span>
                          </td>

                          {/* Chunks */}
                          <td className="py-2.5 px-2 text-center font-mono">
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-400 border border-sky-500/20 font-bold">
                              {doc.total_chunks || 0}
                            </span>
                          </td>

                          {/* Status */}
                          <td className="py-2.5 px-2 text-center">
                            {doc.status === "indexed" ? (
                              <span title="Indexed" className="inline-block text-emerald-400">
                                <CheckCircle2 className="w-4 h-4 mx-auto" />
                              </span>
                            ) : doc.status === "processing" ? (
                              <span title="Indexing in background..." className="inline-block text-amber-400">
                                <RotateCw className="w-4 h-4 mx-auto animate-spin" />
                              </span>
                            ) : (
                              <span title={doc.error_message || "Indexing Failed"} className="inline-block text-rose-400">
                                <AlertTriangle className="w-4 h-4 mx-auto" />
                              </span>
                            )}
                          </td>

                          {/* Date */}
                          <td className="py-2.5 px-2 font-mono text-muted-foreground text-[10px] whitespace-nowrap">
                            {formatKolkataDate(doc.created_at)}
                          </td>

                          {/* Actions */}
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {/* Admin AI Access Toggle */}
                            {isAdmin && doc.user_id ? (
                              <button
                                onClick={() => handleToggleAdminAccess(doc.id)}
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold mr-1.5 transition-colors cursor-pointer ${
                                  isAccessible
                                    ? "bg-emerald-600 text-white hover:bg-emerald-500"
                                    : "bg-muted text-muted-foreground hover:bg-muted/80 border border-border/40"
                                }`}
                                title={
                                  isAccessible
                                    ? "Active in Admin AI — Click to disable"
                                    : "Private to user — Click to include in Admin AI"
                                }
                              >
                                Admin AI: {isAccessible ? "ON" : "OFF"}
                              </button>
                            ) : isAdmin ? (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-sky-500/10 text-sky-400 border border-sky-500/20 mr-1.5">
                                Master
                              </span>
                            ) : null}

                            {/* View File */}
                            {fileUrl && (
                              <a
                                href={fileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1 rounded-lg border border-border/40 hover:bg-muted/50 text-muted-foreground hover:text-foreground inline-flex items-center justify-center mr-1"
                                title="Open File"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}

                            {/* Re-Index */}
                            <button
                              onClick={() => openReindex(doc)}
                              className="p-1 rounded-lg border border-primary/30 hover:bg-primary/10 text-primary inline-flex items-center justify-center mr-1 transition-colors cursor-pointer"
                              title="Re-Index Document"
                            >
                              <RotateCw className="w-3 h-3" />
                            </button>

                            {/* Delete */}
                            <button
                              onClick={() => handleDeleteDoc(doc)}
                              className="p-1 rounded-lg border border-destructive/30 hover:bg-destructive/10 text-destructive inline-flex items-center justify-center transition-colors cursor-pointer"
                              title="Delete Document"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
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

        {/* Right Column: Test Knowledge Search Tool (5 cols) */}
        <div className="lg:col-span-5 space-y-3">
          <div className="rounded-2xl bg-card border border-border/60 shadow-sm p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-border/40 pb-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                <Search className="w-4 h-4 text-sky-400" />
                <span>Test Knowledge Search</span>
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-sky-500/10 text-sky-400 border border-sky-500/20">
                Semantic RAG
              </span>
            </div>

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Ask questions in Bengali or English to preview bot facts retrieved from indexed PDFs.
            </p>

            {/* Quick Search Chips */}
            <div className="flex flex-wrap gap-1.5">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setQuickSearch("PIB latest press releases and schemes")}
                  className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-muted/60 hover:bg-sky-500/15 text-foreground hover:text-sky-400 border border-border/40 hover:border-sky-500/30 transition-all flex items-center gap-1"
                >
                  <Radio className="w-3 h-3 text-sky-400" />
                  <span>PIB Releases</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setQuickSearch("Application fees, payment mode and last date")}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-muted/60 hover:bg-amber-500/15 text-foreground hover:text-amber-400 border border-border/40 hover:border-amber-500/30 transition-all flex items-center gap-1"
              >
                <Coins className="w-3 h-3 text-amber-400" />
                <span>Fee & Dates</span>
              </button>
              <button
                type="button"
                onClick={() => setQuickSearch("Educational qualification, experience and eligibility")}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-muted/60 hover:bg-emerald-500/15 text-foreground hover:text-emerald-400 border border-border/40 hover:border-emerald-500/30 transition-all flex items-center gap-1"
              >
                <GraduationCap className="w-3 h-3 text-emerald-400" />
                <span>Eligibility</span>
              </button>
              <button
                type="button"
                onClick={() => setQuickSearch("Exam pattern, syllabus and age limit criteria")}
                className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-muted/60 hover:bg-rose-500/15 text-foreground hover:text-rose-400 border border-border/40 hover:border-rose-500/30 transition-all flex items-center gap-1"
              >
                <ClipboardList className="w-3 h-3 text-rose-400" />
                <span>Syllabus & Age</span>
              </button>
            </div>

            {/* Search Input Form */}
            <form onSubmit={handleTestSearch} className="flex gap-1.5">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Ask any question regarding indexed documents..."
                required
                className="flex-1 h-9 px-3 rounded-xl bg-background border border-border/60 text-xs focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
              />
              <button
                type="submit"
                disabled={searching}
                className="h-9 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0 disabled:opacity-50"
              >
                <Search className={`w-3.5 h-3.5 ${searching ? "animate-spin" : ""}`} />
                <span>{searching ? "Searching..." : "Search"}</span>
              </button>
            </form>

            {/* Results Container */}
            <div className="max-h-[420px] overflow-y-auto space-y-2.5 pr-1">
              {searching ? (
                <div className="py-12 text-center text-xs text-muted-foreground space-y-2">
                  <RotateCw className="w-6 h-6 animate-spin mx-auto text-primary" />
                  <p>Generating vector query & searching cosine matches...</p>
                </div>
              ) : searchError ? (
                <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                  <span>{searchError}</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground space-y-2">
                  <Lightbulb className="w-8 h-8 mx-auto text-amber-400 opacity-60" />
                  <p className="text-xs">
                    Type any question or tap a quick chip above to test semantic vector retrieval.
                  </p>
                </div>
              ) : (
                <>
                  <div className="text-[11px] text-muted-foreground font-semibold flex items-center justify-between pb-1">
                    <span>
                      Found <strong className="text-foreground">{searchResults.length}</strong> matching excerpts:
                    </span>
                    <span className="text-[10px] font-mono">Sorted by cosine relevance</span>
                  </div>

                  {searchResults.map((r, i) => {
                    const scorePercent = Math.min(100, Math.round((r.score || 0) * 100))
                    return (
                      <div
                        key={i}
                        className="p-3 rounded-xl border border-border/60 bg-muted/30 border-l-4 border-l-primary space-y-1.5 transition-all hover:border-l-emerald-400"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="font-bold text-primary text-xs truncate flex items-center gap-1"
                            title={r.documentTitle}
                          >
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{r.documentTitle || "Document"}</span>
                            {r.pageNumber && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-mono bg-muted text-muted-foreground border border-border/30 shrink-0">
                                P. {r.pageNumber}
                              </span>
                            )}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                            {scorePercent}% Match
                          </span>
                        </div>

                        {/* Visual score meter */}
                        <div className="w-full h-1 rounded-full bg-muted overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-primary to-emerald-400 transition-all duration-300"
                            style={{ width: `${scorePercent}%` }}
                          />
                        </div>

                        {/* Content text */}
                        <div className="text-[11px] text-muted-foreground leading-relaxed whitespace-pre-wrap pt-1 font-sans">
                          {r.content}
                        </div>
                      </div>
                    )
                  })}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Upload PDF Modal */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-background/80 backdrop-blur-sm animate-in fade-in-50">
          <div className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-card border border-border/60 shadow-2xl animate-in zoom-in-95 overflow-hidden">
            {/* Modal Header (Fixed at top) */}
            <div className="flex items-center justify-between border-b border-border/40 px-5 py-3.5 shrink-0 bg-card">
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <FileText className="w-4 h-4 text-rose-500" />
                <span>Upload Notice PDF</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setUploadModalOpen(false)
                  setUploadFile(null)
                  setNoticeTitle("")
                }}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body (Scrollable form content) */}
            <form onSubmit={handleUploadSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
                {/* Notice Title */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Notice Title / Category</label>
                  <input
                    type="text"
                    placeholder="e.g. WB Govt Admission Notification 2026"
                    value={noticeTitle}
                    onChange={(e) => setNoticeTitle(e.target.value)}
                    className="w-full h-8 px-3 rounded-xl bg-background border border-border/60 text-xs focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Optional. Auto-filled from formatted PDF filename.
                  </p>
                </div>

                {/* Extraction Engine */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">OCR & Text Engine</label>
                  <select
                    value={extractionEngine}
                    onChange={(e) => setExtractionEngine(e.target.value)}
                    className="w-full h-8 px-3 rounded-xl bg-background border border-border/60 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
                  >
                    <option value="gemini">Google Gemini Document AI (100% Precision OCR & Table Extraction)</option>
                  </select>
                </div>

                {/* Page Batching Option */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Page Batching Option</label>
                  <select
                    value={uploadBatchSize}
                    onChange={(e) => setUploadBatchSize(e.target.value)}
                    className="w-full h-8 px-3 rounded-xl bg-background border border-border/60 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
                  >
                    <option value="1">1 Page (Single Page — 100% Ultra-Deep for Dense Newspapers)</option>
                    <option value="2">2 Pages per batch (Balanced — Recommended)</option>
                    <option value="3">3 Pages per batch</option>
                    <option value="4">4 Pages per batch (Fastest for Simple Notices)</option>
                  </select>
                  <p className="text-[10px] text-sky-400">
                    Single-page mode allocates a full 8,192 token budget to each individual page.
                  </p>
                </div>

                {/* Admin-only Job Alert Broadcast Switch */}
                {isAdmin && (
                  <div className="p-3 rounded-xl border border-emerald-500/25 bg-emerald-500/5 space-y-1">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="broadcastJobAlertSwitch"
                        className="text-xs font-semibold text-foreground flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Broadcast Job Alert to WhatsApp subscribers</span>
                      </label>
                      <input
                        id="broadcastJobAlertSwitch"
                        type="checkbox"
                        checked={broadcastJobAlert}
                        onChange={(e) => setBroadcastJobAlert(e.target.checked)}
                        className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
                      />
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      When enabled, AI automatically detects if this is a Job, Exam, Scholarship, or Scheme notice and broadcasts an alert to subscribers.
                    </p>
                  </div>
                )}

                {/* Drop Zone */}
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Select PDF Document</label>
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                        onFileChange(e.dataTransfer.files[0])
                      }
                    }}
                    className="p-4 sm:p-5 rounded-xl border-2 border-dashed border-primary/40 hover:border-primary bg-primary/5 hover:bg-primary/10 text-center cursor-pointer transition-all space-y-1.5"
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/pdf"
                      onChange={(e) => onFileChange(e.target.files?.[0] || null)}
                      className="hidden"
                    />

                    {uploadFile ? (
                      <div className="space-y-1">
                        <FileText className="w-7 h-7 text-rose-500 mx-auto" />
                        <p className="text-xs font-bold text-foreground truncate max-w-xs mx-auto">
                          {uploadFile.name}
                        </p>
                        <div className="flex items-center justify-center gap-2">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-muted text-sky-400 border border-border/40">
                            {(uploadFile.size / 1024 / 1024).toFixed(2)} MB
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                            <Check className="w-3 h-3" />
                            <span>Ready to Index</span>
                          </span>
                        </div>
                        <p className="text-[10px] text-muted-foreground pt-0.5">
                          Click or drop another file to change
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <UploadCloud className="w-7 h-7 text-primary mx-auto" />
                        <p className="text-xs font-semibold text-foreground">
                          Tap to choose PDF or drag & drop
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Supports Digital & Scanned PDF notices (Saved to{" "}
                          <code className="font-mono text-sky-400 bg-sky-500/10 px-1 py-0.2 rounded">
                            /uploads/knowledge_base
                          </code>
                          )
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Progress Bar during Upload */}
                {uploading && (
                  <div className="space-y-1 pt-1">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>Extracting & generating vectors via Gemini AI...</span>
                      <span className="font-mono text-primary font-bold">Indexing...</span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                      <div className="h-full bg-primary animate-pulse w-full" />
                    </div>
                  </div>
                )}
              </div>

              {/* Modal Actions (Fixed at bottom) */}
              <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border/40 bg-card shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setUploadModalOpen(false)
                    setUploadFile(null)
                    setNoticeTitle("")
                  }}
                  className="h-8 px-3 rounded-xl border border-border/60 hover:bg-muted text-xs font-semibold text-muted-foreground transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading || !uploadFile}
                  className="h-8 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{uploading ? "Uploading..." : "Upload & Index"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Re-Index Modal */}
      {reindexModalOpen && reindexDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-background/80 backdrop-blur-sm animate-in fade-in-50">
          <div className="w-full max-w-md max-h-[90vh] flex flex-col rounded-2xl bg-card border border-border/60 shadow-2xl animate-in zoom-in-95 overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-border/40 px-5 py-3.5 shrink-0 bg-card">
              <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                <RotateCw className="w-4 h-4 text-primary" />
                <span>Re-Index Document</span>
              </h3>
              <button
                type="button"
                onClick={() => setReindexModalOpen(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body Form */}
            <form onSubmit={handleReindexSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-muted-foreground">Document Title</label>
                  <div className="p-2.5 rounded-xl bg-muted/60 border border-border/40 text-xs font-bold text-primary truncate">
                    {reindexDoc.title || reindexDoc.original_filename}
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Extraction Engine</label>
                  <select
                    value={reindexEngine}
                    onChange={(e) => setReindexEngine(e.target.value)}
                    className="w-full h-8 px-3 rounded-xl bg-background border border-border/60 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
                  >
                    <option value="gemini">Google Gemini Document AI (100% Full-Document OCR)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-foreground">Page Batching Option</label>
                  <select
                    value={reindexBatchSize}
                    onChange={(e) => setReindexBatchSize(e.target.value)}
                    className="w-full h-8 px-3 rounded-xl bg-background border border-border/60 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary shadow-xs"
                  >
                    <option value="1">1 Page (Single Page — 100% Ultra-Deep for Dense Newspapers)</option>
                    <option value="2">2 Pages per batch (Balanced — Recommended)</option>
                    <option value="3">3 Pages per batch</option>
                    <option value="4">4 Pages per batch (Fastest for Simple Notices)</option>
                  </select>
                  <p className="text-[10px] text-muted-foreground">
                    Use 1 Page for dense Bengali newspapers like Anandabazar Patrika.
                  </p>
                </div>
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-border/40 bg-card shrink-0">
                <button
                  type="button"
                  onClick={() => setReindexModalOpen(false)}
                  className="h-8 px-3 rounded-xl border border-border/60 hover:bg-muted text-xs font-semibold text-muted-foreground transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reindexing}
                  className="h-8 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                >
                  <RotateCw className={`w-3.5 h-3.5 ${reindexing ? "animate-spin" : ""}`} />
                  <span>{reindexing ? "Starting..." : "Start Re-Indexing"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
export default KnowledgeBase
