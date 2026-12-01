import React, { useState, useEffect, useMemo, useRef, useCallback } from "react"
import {
  Map,
  Search,
  Download,
  Printer,
  Send,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  FileText,
  KeyRound,
  Compass,
  Layers,
  User,
  Users,
  Building,
  MapPin,
  FileCheck2,
  ShieldCheck,
  Check,
  X,
  Database,
  History,
  Eye,
  Trash2,
  ExternalLink,
  Clock,
  FileDown,
  Phone,
  Copy,
  CheckCheck,
  Sparkles,
  ListFilter,
  Zap
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { Navigate } from "react-router-dom"
import { isUserAdmin } from "@/lib/auth"

interface District {
  dcode: string
  eng_dname?: string
  uni_dname?: string
  districtName?: string
}

interface Block {
  bcode?: string
  blockKey?: { bcode: string }
  eng_bname?: string
  uni_bname?: string
  blockName?: string
}

interface Mouza {
  moucode: string
  mouName?: string
  mouzaName?: string
  jlNo?: string
}

interface CoSharer {
  name?: string
  ownerName?: string
  guardian?: string
  fatherOrHusband?: string
  khatianNo?: string | number
  share?: string | number
  areaAcre?: string | number
  shareArea?: string | number
  possessor?: string
  remarks?: string
}

interface PlotData {
  plotNo: string | number
  plotNoOnly?: string | number
  bataPlotNo?: string | number
  classification?: string
  totalAreaAcre?: string | number
  totalAreaSatak?: string | number
  coSharers?: CoSharer[]
  owners?: CoSharer[]
  isParentMapFallback?: boolean
  mapTargetPlot?: string | number
}

interface KhatianPlot {
  plotNo?: string | number
  classification?: string
  totalArea?: string | number
  totalLand?: string | number
  share?: string | number
  shareArea?: string | number
  shareLand?: string | number
}

interface KhatianData {
  khatianNo: string | number
  ownerType?: string
  totalLand?: string | number
  creationDate?: string
  ownerName?: string
  fatherOrHusband?: string
  address?: string
  plots?: KhatianPlot[]
}

interface SearchLocation {
  dcode?: string
  bcode?: string
  mcode?: string
  districtName?: string
  blockName?: string
  mouzaName?: string
  jlNo?: string | number
}

interface SearchResultPayload {
  recordType: "plot" | "khatian"
  data: PlotData | KhatianData
  location: SearchLocation
  svgMap?: string | null
  isFromCache?: boolean
  isLive?: boolean
  savedAt?: string | Date
}

export function Banglarbhumi() {
  if (!isUserAdmin()) {
    return <Navigate to="/dashboard" replace />
  }

  const [activeTab, setActiveTab] = useState<"smart" | "dropdown" | "history" | "tracker">("smart")
  const [smartQuery, setSmartQuery] = useState("")

  // Dropdown states
  const [districts, setDistricts] = useState<District[]>([])
  const [blocks, setBlocks] = useState<Block[]>([])
  const [mouzas, setMouzas] = useState<Mouza[]>([])

  const [selectedDist, setSelectedDist] = useState("")
  const [selectedBlock, setSelectedBlock] = useState("")
  const [selectedMouza, setSelectedMouza] = useState("")

  // Sort order for Standard Selection dropdowns: "code" (Code Wise) or "name" (Alphabetical)
  const [sortOrder, setSortOrder] = useState<"code" | "name">("code")

  const sortedDistricts = useMemo(() => {
    return [...districts].sort((a, b) => {
      const codeA = parseInt(a.dcode, 10) || 0
      const codeB = parseInt(b.dcode, 10) || 0
      const nameA = (a.eng_dname || a.uni_dname || a.districtName || "").trim()
      const nameB = (b.eng_dname || b.uni_dname || b.districtName || "").trim()
      if (sortOrder === "name") {
        return nameA.localeCompare(nameB, undefined, { sensitivity: "base" })
      }
      return codeA - codeB
    })
  }, [districts, sortOrder])

  const sortedBlocks = useMemo(() => {
    return [...blocks].sort((a, b) => {
      const rawCodeA = String(a.blockKey?.bcode || a.bcode || "").replace(/_.*$/, "")
      const rawCodeB = String(b.blockKey?.bcode || b.bcode || "").replace(/_.*$/, "")
      const codeA = parseInt(rawCodeA, 10) || 0
      const codeB = parseInt(rawCodeB, 10) || 0
      const nameA = (a.eng_bname || a.uni_bname || a.blockName || "").trim()
      const nameB = (b.eng_bname || b.uni_bname || b.blockName || "").trim()
      if (sortOrder === "name") {
        return nameA.localeCompare(nameB, undefined, { sensitivity: "base" })
      }
      return codeA - codeB
    })
  }, [blocks, sortOrder])

  const sortedMouzas = useMemo(() => {
    return [...mouzas].sort((a, b) => {
      const rawCodeA = String(a.moucode || a.jlNo || "").replace(/\D/g, "")
      const rawCodeB = String(b.moucode || b.jlNo || "").replace(/\D/g, "")
      const codeA = parseInt(rawCodeA, 10) || 0
      const codeB = parseInt(rawCodeB, 10) || 0

      const rawNameA = a.mouName || a.mouzaName || ""
      const rawNameB = b.mouName || b.mouzaName || ""
      const cleanNameA = rawNameA.replace(/^\[\s*\d+\s*\]\s*/, "").trim()
      const cleanNameB = rawNameB.replace(/^\[\s*\d+\s*\]\s*/, "").trim()

      if (sortOrder === "name") {
        return cleanNameA.localeCompare(cleanNameB, undefined, { sensitivity: "base" })
      }
      return codeA - codeB
    })
  }, [mouzas, sortOrder])

  const [searchType, setSearchType] = useState<"plot" | "khatian">("plot")
  const [plotNo, setPlotNo] = useState("")
  const [bataNo, setBataNo] = useState("")
  const [khatianNo, setKhatianNo] = useState("")

  // Loading, Results & Cache Mode
  const [loading, setLoading] = useState(false)
  const [forceLive, setForceLive] = useState(false)
  const [result, setResult] = useState<SearchResultPayload | null>(null)
  const [recordDetailModalOpen, setRecordDetailModalOpen] = useState(false)

  // History states with Infinite Scroll Pagination
  const [historyRecords, setHistoryRecords] = useState<any[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false)
  const [historyHasMore, setHistoryHasMore] = useState(true)
  const [historySearch, setHistorySearch] = useState("")
  const historySentinelRef = useRef<HTMLDivElement | null>(null)

  // Applications Tracker states
  const [applications, setApplications] = useState<any[]>([])
  const [appsTotal, setAppsTotal] = useState(0)
  const [appsSummary, setAppsSummary] = useState<{
    total?: number
    pending?: number
    delivered?: number
    rejected?: number
    delivered_today?: number
  }>({})
  const [appsLoading, setAppsLoading] = useState(false)
  const [appsSearch, setAppsSearch] = useState("")
  const [appsStatusFilter, setAppsStatusFilter] = useState("ALL")
  const [trackerRunning, setTrackerRunning] = useState(false)
  const [checkingUrn, setCheckingUrn] = useState<string | null>(null)
  const [itemPdfDownloading, setItemPdfDownloading] = useState<number | string | null>(null)

  // Signed RoR / PI WhatsApp modal states
  const [signedWaModalOpen, setSignedWaModalOpen] = useState(false)
  const [signedWaUrn, setSignedWaUrn] = useState("")
  const [signedWaPhone, setSignedWaPhone] = useState("")
  const [signedWaSending, setSignedWaSending] = useState(false)

  // Session & OTP states
  const [sessionStatus, setSessionStatus] = useState<{ isLoggedIn: boolean; username?: string }>({ isLoggedIn: false })
  const [otpModalOpen, setOtpModalOpen] = useState(false)
  const [otpCode, setOtpCode] = useState("")
  const [otpSubmitting, setOtpSubmitting] = useState(false)

  // WhatsApp states
  const [waModalOpen, setWaModalOpen] = useState(false)
  const [waPhone, setWaPhone] = useState("")
  const [waSessions, setWaSessions] = useState<{ id: string; name: string }[]>([])
  const [selectedWaSess, setSelectedWaSess] = useState("auto")
  const [waSending, setWaSending] = useState(false)

  // PDF action loading
  const [pdfDownloading, setPdfDownloading] = useState(false)

  useEffect(() => {
    checkStatus()
    loadDistricts()
    loadWhatsAppSessions()
    loadHistory("")
    loadApplications("", "ALL")
  }, [])

  // Lock body scroll and listen for Escape key when Quick View Modal / Bottom Sheet is open
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && recordDetailModalOpen) {
        setRecordDetailModalOpen(false)
      }
    }
    if (recordDetailModalOpen) {
      document.body.style.overflow = "hidden"
      window.addEventListener("keydown", handleKeyDown)
    } else {
      document.body.style.overflow = ""
    }
    return () => {
      document.body.style.overflow = ""
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [recordDetailModalOpen])

  const checkStatus = async () => {
    try {
      const res = await api.get("/banglarbhumi/status")
      if (res?.data) {
        setSessionStatus(res.data)
      }
    } catch {
      // silent
    }
  }

  const loadDistricts = async () => {
    try {
      const res = await api.get("/banglarbhumi/districts")
      if (Array.isArray(res?.data)) {
        setDistricts(res.data)
      }
    } catch {
      toast.error("জেলা তালিকা লোড করতে ব্যর্থ হয়েছে")
    }
  }

  const handleDistrictChange = async (dcode: string) => {
    setSelectedDist(dcode)
    setSelectedBlock("")
    setSelectedMouza("")
    setBlocks([])
    setMouzas([])

    if (!dcode) return
    try {
      const res = await api.get(`/banglarbhumi/blocks/${dcode}`)
      if (Array.isArray(res?.data)) {
        setBlocks(res.data)
      }
    } catch {
      toast.error("ব্লক তালিকা আনতে ব্যর্থ হয়েছে")
    }
  }

  const handleBlockChange = async (bcode: string) => {
    setSelectedBlock(bcode)
    setSelectedMouza("")
    setMouzas([])

    if (!selectedDist || !bcode) return
    try {
      const res = await api.get(`/banglarbhumi/mouzas/${selectedDist}/${bcode}`)
      if (Array.isArray(res?.data)) {
        setMouzas(res.data)
      }
    } catch {
      toast.error("মৌজা তালিকা আনতে ব্যর্থ হয়েছে")
    }
  }

  const loadWhatsAppSessions = async () => {
    try {
      const res = await api.get("/sessions")
      const list = res?.data || []
      const connected = list
        .filter((s: any) => (s.status || "").toLowerCase() === "connected")
        .map((s: any) => ({
          id: s.session_id || s.sessionId,
          name: `${s.name || s.session_id || s.sessionId} (+${s.phone_number || s.phoneNumber || ""})`
        }))
      setWaSessions(connected)
    } catch {
      // ignore
    }
  }

  // Request Portal Login OTP
  const handleRequestOtp = async () => {
    try {
      toast.info("বাংলার ভূমি পোর্টাল থেকে OTP রিকোয়েস্ট করা হচ্ছে...")
      const res = await api.post("/banglarbhumi/login/otp", {})
      toast.success(res.message || "OTP পাঠানো হয়েছে!")
      setOtpCode("")
      setOtpModalOpen(true)
    } catch (err: any) {
      toast.error(err.message || "OTP রিকোয়েস্ট ব্যর্থ হয়েছে")
    }
  }

  // Submit Login OTP
  const handleSubmitOtp = async () => {
    if (!otpCode || otpCode.trim().length < 4) {
      toast.warning("সঠিক OTP প্রদান করুন")
      return
    }
    setOtpSubmitting(true)
    try {
      const res = await api.post("/banglarbhumi/login/verify", { otp: otpCode.trim() })
      toast.success(res.message || "সফলভাবে লগইন হয়েছে!")
      setOtpModalOpen(false)
      checkStatus()
    } catch (err: any) {
      toast.error(err.message || "OTP ভেরিফিকেশন ব্যর্থ হয়েছে")
    } finally {
      setOtpSubmitting(false)
    }
  }

  // Search by Smart Query
  const handleSmartSearch = async (e?: React.FormEvent, overrideLive?: boolean) => {
    if (e) e.preventDefault()
    if (!smartQuery.trim()) {
      toast.warning("অনুসন্ধান টেক্সট লিখুন")
      return
    }
    const isLiveSearch = overrideLive !== undefined ? overrideLive : forceLive
    setLoading(true)
    setResult(null)
    try {
      const res = await api.post("/banglarbhumi/search", { query: smartQuery.trim(), live: isLiveSearch })
      if (res?.data) {
        setResult(res.data)
        loadHistory()
        if (res.data.isFromCache) {
          toast.success("ডাটাবেস ক্যাশ থেকে সংরক্ষিত রেকর্ড পাওয়া গেছে!")
        } else {
          toast.success("সরকারি পোর্টাল থেকে লাইভ রেকর্ড সংগৃহীত হয়েছে!")
        }
      } else {
        toast.warning("কোনো তথ্য পাওয়া যায়নি")
      }
    } catch (err: any) {
      toast.error(err.message || "অনুসন্ধান ব্যর্থ হয়েছে")
    } finally {
      setLoading(false)
    }
  }

  // Search by Dropdown
  const handleDropdownSearch = async (e?: React.FormEvent, overrideLive?: boolean) => {
    if (e) e.preventDefault()
    if (!selectedDist || !selectedBlock || !selectedMouza) {
      toast.warning("জেলা, ব্লক ও মৌজা নির্বাচন করুন")
      return
    }
    if (searchType === "plot" && !plotNo.trim()) {
      toast.warning("দাগ নম্বর লিখুন")
      return
    }
    if (searchType === "khatian" && !khatianNo.trim()) {
      toast.warning("খতিয়ান নম্বর লিখুন")
      return
    }

    const distObj = districts.find(d => d.dcode === selectedDist)
    const blockObj = blocks.find(b => {
      const code = b.blockKey?.bcode || b.bcode || ""
      const status = (b as any).update_status || "NEW"
      const fullCode = String(code).includes("_") ? code : `${code}_${status}`
      return fullCode === selectedBlock || code === selectedBlock || code === String(selectedBlock).split('_')[0]
    })
    const mouzaObj = mouzas.find(m => m.moucode === selectedMouza)

    let pNo = plotNo.trim()
    let bNo = bataNo.trim()
    if (pNo.includes("/")) {
      const parts = pNo.split("/")
      pNo = parts[0].trim()
      if (!bNo) bNo = parts[1].trim()
    }

    const isLiveSearch = overrideLive !== undefined ? overrideLive : forceLive

    const payload = {
      type: searchType,
      dcode: selectedDist,
      bcode: selectedBlock,
      mcode: selectedMouza,
      plotNo: searchType === "plot" ? pNo : "",
      bataNo: searchType === "plot" ? bNo : "",
      khatianNo: searchType === "khatian" ? khatianNo.trim() : "",
      districtName: distObj?.eng_dname || distObj?.uni_dname || distObj?.districtName,
      blockName: blockObj?.eng_bname || blockObj?.uni_bname || blockObj?.blockName,
      mouzaName: mouzaObj?.mouName || mouzaObj?.mouzaName,
      live: isLiveSearch
    }

    setLoading(true)
    setResult(null)
    try {
      const res = await api.post("/banglarbhumi/search", payload)
      if (res?.data) {
        setResult(res.data)
        loadHistory()
        if (res.data.isFromCache) {
          toast.success("ডাটাবেস ক্যাশ থেকে সংরক্ষিত রেকর্ড পাওয়া গেছে!")
        } else {
          toast.success("সরকারি পোর্টাল থেকে লাইভ রেকর্ড সংগৃহীত হয়েছে!")
        }
      } else {
        toast.warning("কোনো তথ্য পাওয়া যায়নি")
      }
    } catch (err: any) {
      toast.error(err.message || "অনুসন্ধান ব্যর্থ হয়েছে")
    } finally {
      setLoading(false)
    }
  }

  // Force Live Refresh for already queried record
  const handleLiveRefresh = async () => {
    if (!result) return

    // 1. If currently in smart search tab with an active query, refresh via smart search
    if (activeTab === "smart" && smartQuery.trim()) {
      await handleSmartSearch(undefined, true)
      loadHistory()
      return
    }

    // 2. Direct robust live refresh using currently active record's location & identifiers
    // (Seamlessly works whether viewed from History, Smart Search or Dropdown)
    const loc = result.location
    if (loc && loc.dcode && loc.bcode && loc.mcode) {
      const isPlot = result.recordType === "plot"
      const resData = result.data as any
      let pNo = String(resData?.plotNo || "").trim()
      let bNo = String(resData?.bataPlotNo || "").trim()
      if (pNo.includes("/")) {
        const parts = pNo.split("/")
        pNo = parts[0].trim()
        if (!bNo) bNo = parts[1].trim()
      }
      const kNo = String(resData?.khatianNo || "").trim()

      const payload = {
        type: result.recordType,
        dcode: loc.dcode,
        bcode: loc.bcode,
        mcode: loc.mcode,
        plotNo: isPlot ? pNo : "",
        bataNo: isPlot ? bNo : "",
        khatianNo: !isPlot ? kNo : "",
        districtName: loc.districtName,
        blockName: loc.blockName,
        mouzaName: loc.mouzaName,
        live: true
      }

      setLoading(true)
      try {
        const res = await api.post("/banglarbhumi/search", payload)
        if (res?.data) {
          setResult(res.data)
          loadHistory()
          toast.success("সরকারি পোর্টাল থেকে সরাসরি নতুন লাইভ রেকর্ড আপডেট হয়েছে!")
        } else {
          toast.warning("কোনো তথ্য পাওয়া যায়নি")
        }
      } catch (err: any) {
        toast.error(err.message || "লাইভ রিফ্রেশ ব্যর্থ হয়েছে")
      } finally {
        setLoading(false)
      }
      return
    }

    // 3. Fallback to dropdown search if dropdowns are populated
    if (selectedDist && selectedBlock && selectedMouza) {
      await handleDropdownSearch(undefined, true)
      loadHistory()
      return
    }

    toast.warning("জেলা, ব্লক ও মৌজা নির্বাচন করুন")
  }

  // Load Saved Records History (Initial load or search query reset)
  const loadHistory = async (searchQuery = historySearch, reset = true) => {
    if (reset) {
      setHistoryLoading(true)
    } else {
      setHistoryLoadingMore(true)
    }
    try {
      const q = (searchQuery !== undefined ? searchQuery : historySearch).trim()
      const offset = reset ? 0 : historyRecords.length
      const res = await api.get(`/banglarbhumi/history?search=${encodeURIComponent(q)}&limit=50&offset=${offset}`)
      if (res?.data) {
        const fetched: any[] = res.data.records || []
        const total: number = res.data.total || 0
        setHistoryTotal(total)
        if (reset) {
          setHistoryRecords(fetched)
          setHistoryHasMore(fetched.length < total && fetched.length > 0)
        } else {
          setHistoryRecords(prev => {
            const ids = new Set(prev.map(r => r.id))
            const fresh = fetched.filter(r => !ids.has(r.id))
            const combined = [...prev, ...fresh]
            setHistoryHasMore(combined.length < total && fetched.length > 0)
            return combined
          })
        }
      }
    } catch {
      // silent
    } finally {
      setHistoryLoading(false)
      setHistoryLoadingMore(false)
    }
  }

  // Load next page on scroll
  const loadMoreHistory = useCallback(async () => {
    if (historyLoading || historyLoadingMore || !historyHasMore) return
    const offset = historyRecords.length
    if (historyTotal > 0 && offset >= historyTotal) {
      setHistoryHasMore(false)
      return
    }

    setHistoryLoadingMore(true)
    try {
      const q = historySearch.trim()
      const res = await api.get(`/banglarbhumi/history?search=${encodeURIComponent(q)}&limit=50&offset=${offset}`)
      if (res?.data) {
        const fetched: any[] = res.data.records || []
        const total: number = res.data.total || 0
        setHistoryTotal(total)
        setHistoryRecords(prev => {
          const ids = new Set(prev.map(r => r.id))
          const fresh = fetched.filter(r => !ids.has(r.id))
          const combined = [...prev, ...fresh]
          setHistoryHasMore(combined.length < total && fetched.length > 0)
          return combined
        })
      }
    } catch {
      // silent
    } finally {
      setHistoryLoadingMore(false)
    }
  }, [historyLoading, historyLoadingMore, historyHasMore, historyRecords.length, historyTotal, historySearch])

  // Auto-load on scroll intersection observer
  useEffect(() => {
    if (activeTab !== "history") return
    if (!historyHasMore || historyLoading || historyLoadingMore) return

    const observer = new IntersectionObserver(
      (entries) => {
        const first = entries[0]
        if (first && first.isIntersecting) {
          loadMoreHistory()
        }
      },
      { rootMargin: "300px", threshold: 0.1 }
    )

    const el = historySentinelRef.current
    if (el) observer.observe(el)

    return () => {
      if (el) observer.unobserve(el)
      observer.disconnect()
    }
  }, [activeTab, historyHasMore, historyLoading, historyLoadingMore, loadMoreHistory])

  // Delete a saved record
  const handleDeleteHistory = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm("আপনি কি নিশ্চিত এই সংরক্ষিত রেকর্ডটি ক্যাশ থেকে মুছে ফেলতে চান?")) return
    try {
      await api.delete(`/banglarbhumi/history/${id}`)
      toast.success("রেকর্ড সফলভাবে মুছে ফেলা হয়েছে")
      loadHistory()
    } catch (err: any) {
      toast.error(err.message || "রেকর্ড মুছতে ব্যর্থ হয়েছে")
    }
  }

  // Load Tracked Applications
  const loadApplications = async (searchQuery = appsSearch, statusFilter = appsStatusFilter) => {
    setAppsLoading(true)
    try {
      const q = (searchQuery || "").trim()
      const st = (statusFilter || "ALL").trim()
      const res = await api.get(`/banglarbhumi/applications?search=${encodeURIComponent(q)}&status=${encodeURIComponent(st)}&limit=50`)
      if (res?.data) {
        setApplications(res.data.applications || [])
        setAppsTotal(res.data.total || 0)
        setAppsSummary(res.data.summary || {})
      }
    } catch {
      // silent
    } finally {
      setAppsLoading(false)
    }
  }

  // Trigger Immediate Tracker Check Cycle
  const handleRunTrackerNow = async () => {
    setTrackerRunning(true)
    try {
      toast.info("স্বয়ংক্রিয় ট্র্যাকার রান হচ্ছে... BL&LRO ডিজিটাল স্বাক্ষর স্ট্যাটাস চেক করা হচ্ছে...")
      const res = await api.post("/banglarbhumi/tracker/run", {})
      const d = res?.data || {}
      toast.success(
        `ট্র্যাকার সম্পন্ন! চেক করা হয়েছে: ${d.checked || 0}, নতুন ডেলিভারি: ${d.delivered || 0}, অপেক্ষারত: ${d.stillPending || 0}`
      )
      loadApplications()
    } catch (err: any) {
      toast.error(err.message || "ট্র্যাকার রান করতে ব্যর্থ হয়েছে")
    } finally {
      setTrackerRunning(false)
    }
  }

  // Check Single Application Status Now
  const handleCheckSingleUrn = async (urn: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    if (!urn) return
    setCheckingUrn(urn)
    try {
      toast.info(`URN ${urn}-এর ডিজিটাল সাইন স্ট্যাটাস যাচাই করা হচ্ছে...`)
      const res = await api.get(`/banglarbhumi/tracker/check/${encodeURIComponent(urn)}`)
      const st = res?.data?.status
      if (st === "SIGNED") {
        toast.success(`${urn}: ডিজিটাল স্বাক্ষর সম্পন্ন হয়েছে! PDF তৈরি আছে।`)
      } else if (st === "REJECTED") {
        toast.error(`${urn}: আবেদনটি BL&LRO থেকে বাতিল (Rejected) করা হয়েছে।`)
      } else {
        toast.info(`${urn}: এখনও প্রক্রিয়াধীন (Pending) রয়েছে।`)
      }
      loadApplications()
    } catch (err: any) {
      toast.error(err.message || "স্ট্যাটাস যাচাই করতে ব্যর্থ হয়েছে")
    } finally {
      setCheckingUrn(null)
    }
  }

  // Delete an Application from Tracker
  const handleDeleteApplication = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm("আপনি কি নিশ্চিত এই আবেদনটি ট্র্যাকার থেকে মুছে ফেলতে চান?")) return
    try {
      await api.delete(`/banglarbhumi/tracker/applications/${id}`)
      toast.success("আবেদন সফলভাবে মুছে ফেলা হয়েছে")
      loadApplications()
    } catch (err: any) {
      toast.error(err.message || "আবেদন মুছতে ব্যর্থ হয়েছে")
    }
  }

  // Download Direct PDF Slip for a Specific History Item
  const handleDownloadPdfForItem = async (item: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setItemPdfDownloading(item.id)
    try {
      toast.info(`PDF স্লিপ প্রস্তুত করা হচ্ছে (${item.recordType === "plot" ? `দাগ ${item.queryNumber}` : `খতিয়ান ${item.queryNumber}`})...`)
      const token = localStorage.getItem("jwt_token") || localStorage.getItem("token")
      const res = await fetch("/api/banglarbhumi/pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          type: item.recordType,
          data: item.data,
          location: item.location || {
            dcode: item.dcode,
            bcode: item.bcode,
            mcode: item.mcode,
            districtName: item.districtName,
            blockName: item.blockName,
            mouzaName: item.mouzaName,
            jlNo: item.jlNo
          }
        })
      })

      if (!res.ok) throw new Error("PDF জেনারেশন ব্যর্থ হয়েছে")
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      const cleanNo = String(item.queryNumber || "record").replace(/[\/\\]/g, "_")
      a.download = `Banglarbhumi_${item.recordType === "plot" ? "Dag" : "Khatian"}_${cleanNo}.pdf`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      toast.success("PDF সফলভাবে ডাউনলোড হয়েছে!")
    } catch (err: any) {
      toast.error(err.message || "PDF ডাউনলোড করতে ব্যর্থ হয়েছে")
    } finally {
      setItemPdfDownloading(null)
    }
  }

  // Download Official BL&LRO Digitally Signed PDF
  const handleDownloadSignedPdf = async (urn: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setItemPdfDownloading(urn)
    try {
      toast.info(`ডিজিটালি স্বাক্ষরিত PDF ডাউনলোড হচ্ছে (${urn})...`)
      const token = localStorage.getItem("jwt_token") || localStorage.getItem("token")
      const res = await fetch(`/api/banglarbhumi/signed-pdf?appliNo=${encodeURIComponent(urn)}&download=true`, {
        method: "GET",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        }
      })

      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        throw new Error(json.message || "স্বাক্ষরিত কপি খুঁজে পাওয়া যায়নি বা প্রস্তুত হয়নি")
      }

      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `${urn.toUpperCase()}_Signed.pdf`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      toast.success("অফিশিয়াল ডিজিটালি স্বাক্ষরিত PDF ডাউনলোড সম্পন্ন!")
    } catch (err: any) {
      toast.error(err.message || "স্বাক্ষরিত PDF ডাউনলোড ব্যর্থ হয়েছে")
    } finally {
      setItemPdfDownloading(null)
    }
  }

  // Copy text helper
  const handleCopyText = (text: string, label: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    navigator.clipboard.writeText(text)
    toast.success(`${label} কপি করা হয়েছে!`)
  }

  // Open Signed WhatsApp send modal
  const handleOpenSendSignedWa = (app: any, e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setSignedWaUrn(app.urn)
    setSignedWaPhone(app.customer_phone || "")
    setSignedWaModalOpen(true)
  }

  // Send Signed PDF to WhatsApp
  const handleSendSignedPdfToWa = async () => {
    if (!signedWaUrn || !signedWaPhone.trim()) {
      toast.warning("গ্রাহকের মোবাইল নম্বর লিখুন")
      return
    }
    setSignedWaSending(true)
    try {
      toast.info(`+${signedWaPhone} নম্বরে স্বাক্ষরিত কপি পাঠানো হচ্ছে...`)
      const res = await api.post("/banglarbhumi/signed-pdf/send-whatsapp", {
        appliNo: signedWaUrn,
        recipientPhone: signedWaPhone.trim(),
        sessionId: selectedWaSess === "auto" ? undefined : selectedWaSess
      })
      toast.success(res.message || "হোয়াটসঅ্যাপে সফলভাবে স্বাক্ষরিত PDF পাঠানো হয়েছে!")
      setSignedWaModalOpen(false)
      loadApplications()
    } catch (err: any) {
      toast.error(err.message || "হোয়াটসঅ্যাপে পাঠানো ব্যর্থ হয়েছে")
    } finally {
      setSignedWaSending(false)
    }
  }

  // Select a record from history table into main view & quick view modal
  const handleSelectHistoryRecord = (item: any) => {
    const loc = item.location || {
      dcode: item.dcode,
      bcode: item.bcode,
      mcode: item.mcode,
      districtName: item.districtName,
      blockName: item.blockName,
      mouzaName: item.mouzaName,
      jlNo: item.jlNo
    }

    setResult({
      recordType: item.recordType,
      data: item.data,
      location: loc,
      svgMap: null,
      isFromCache: true,
      savedAt: item.updatedAt
    })
    setRecordDetailModalOpen(true)
    toast.success(`রেকর্ড লোড করা হয়েছে (${item.recordType === "plot" ? `দাগ ${item.queryNumber}` : `খতিয়ান ${item.queryNumber}`})`)
  }

  // Download PDF
  const handleDownloadPdf = async () => {
    if (!result) return
    setPdfDownloading(true)
    try {
      toast.info("অফিশিয়াল A4 PDF তৈরি করা হচ্ছে...")
      const token = localStorage.getItem("jwt_token") || localStorage.getItem("token")
      const res = await fetch("/api/banglarbhumi/pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          type: result.recordType,
          data: result.data,
          location: result.location
        })
      })

      if (!res.ok) throw new Error("PDF জেনারেশন ব্যর্থ হয়েছে")
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      const rawNo = result.recordType === "plot" ? (result.data as PlotData).plotNo : (result.data as KhatianData).khatianNo
      const cleanNo = String(rawNo).replace(/[\/\\]/g, "_")
      a.download = `Banglarbhumi_${result.recordType === "plot" ? "Dag" : "Khatian"}_${cleanNo}.pdf`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      toast.success("PDF সফলভাবে ডাউনলোড হয়েছে!")
    } catch (err: any) {
      toast.error(err.message || "PDF ডাউনলোড ব্যর্থ হয়েছে")
    } finally {
      setPdfDownloading(false)
    }
  }

  // Print PDF directly
  const handlePrintPdf = async () => {
    if (!result) return
    try {
      const token = localStorage.getItem("jwt_token") || localStorage.getItem("token")
      const res = await fetch("/api/banglarbhumi/pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          type: result.recordType,
          data: result.data,
          location: result.location
        })
      })
      if (!res.ok) throw new Error("PDF তৈরি করা সম্ভব হয়নি")
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const win = window.open(url, "_blank")
      win?.focus()
    } catch (err: any) {
      toast.error(err.message || "প্রিন্ট উইন্ডো খুলতে ব্যর্থ হয়েছে")
    }
  }

  // Send WhatsApp Slip
  const handleSendWhatsApp = async () => {
    if (!result) return
    const cleanPhone = waPhone.trim().replace(/[^0-9]/g, "")
    if (!cleanPhone || cleanPhone.length < 10) {
      toast.warning("সঠিক ১০ সংখ্যার মোবাইল নম্বর দিন")
      return
    }

    setWaSending(true)
    try {
      toast.info("হোয়াটসঅ্যাপে অফিশিয়াল স্লিপ পাঠানো হচ্ছে...")
      const res = await api.post("/banglarbhumi/send-whatsapp", {
        recipientPhone: cleanPhone,
        sessionId: selectedWaSess,
        type: result.recordType,
        data: result.data,
        location: result.location
      })
      toast.success(res.message || "হোয়াটসঅ্যাপে সফলভাবে পাঠানো হয়েছে!")
      setWaModalOpen(false)
      setWaPhone("")
    } catch (err: any) {
      toast.error(err.message || "হোয়াটসঅ্যাপে পাঠানো ব্যর্থ হয়েছে")
    } finally {
      setWaSending(false)
    }
  }

  const plotRecord = result?.recordType === "plot" ? (result.data as PlotData) : null
  const khatianRecord = result?.recordType === "khatian" ? (result.data as KhatianData) : null
  const coSharers = plotRecord ? (plotRecord.coSharers && plotRecord.coSharers.length > 0 ? plotRecord.coSharers : (plotRecord.owners || [])) : []

  // Shared details layout for both Inline and Quick View Modal / Bottom Sheet
  const renderDetailCards = (_isModal: boolean = false) => {
    if (!result) return null;
    return (
      <div className="space-y-6">
        {/* Plot Record View */}
        {result.recordType === "plot" && plotRecord && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Co-Sharers Table (2 cols on large screen) */}
            <div className="lg:col-span-2 space-y-4">
              <Card className="border-border/60">
                <CardHeader className="py-3 px-4 border-b border-border/40">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Users className="h-4 w-4 text-emerald-500" />
                      অংশীদারদের তালিকা (Co-sharers)
                    </CardTitle>
                    <Badge variant="secondary" className="text-xs">
                      মোট অংশীদার: {coSharers.length} জন
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-muted/50 text-muted-foreground uppercase text-[10px] tracking-wider">
                        <tr>
                          <th className="py-2.5 px-3 text-center">#</th>
                          <th className="py-2.5 px-3 text-center">খতিয়ান নং</th>
                          <th className="py-2.5 px-3">অংশীদারের নাম</th>
                          <th className="py-2.5 px-3">পিতা/স্বামীর নাম</th>
                          <th className="py-2.5 px-3 text-right">অংশ (শেয়ার)</th>
                          <th className="py-2.5 px-3 text-right">অংশ অনুযায়ী জমি</th>
                          <th className="py-2.5 px-3 text-center">দখলদার</th>
                          <th className="py-2.5 px-3 text-center">মন্তব্য</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {coSharers.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-6 text-center text-muted-foreground">
                              কোনো অংশীদার পাওয়া যায়নি
                            </td>
                          </tr>
                        ) : (
                          coSharers.map((c, idx) => {
                            const area = c.areaAcre || c.shareArea || "0"
                            const satak = (parseFloat(String(area)) * 100).toFixed(2)
                            return (
                              <tr key={idx} className="hover:bg-muted/30 transition-colors">
                                <td className="py-2.5 px-3 text-center text-muted-foreground">{idx + 1}</td>
                                <td className="py-2.5 px-3 text-center font-bold text-rose-500">{c.khatianNo || "-"}</td>
                                <td className="py-2.5 px-3 font-semibold text-foreground">
                                  {String(c.name || c.ownerName || "-").replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, " ").replace(/\s+/g, " ").trim() || "-"}
                                </td>
                                <td className="py-2.5 px-3 text-muted-foreground">{c.guardian || c.fatherOrHusband || "-"}</td>
                                <td className="py-2.5 px-3 text-right font-mono">{c.share || "-"}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-emerald-500">
                                  {area} একর ({satak} শতক)
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  {c.possessor && c.possessor !== 'Nil' ? (
                                    <Badge variant="outline" className="text-[10px] bg-amber-500/10 text-amber-400 border-amber-500/30 font-bold">
                                      {c.possessor}
                                    </Badge>
                                  ) : (
                                    <span className="text-muted-foreground">-</span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 text-center text-muted-foreground">{c.remarks || "-"}</td>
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

            {/* Plot Meta & Cadastral Map (1 col) */}
            <div className="space-y-4">
              {/* Meta summary card */}
              <Card className="border-border/60">
                <CardHeader className="py-3 px-4 border-b border-border/40">
                  <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">
                    দাগের সংক্ষিপ্ত বিবরণ
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 space-y-2.5 text-xs">
                  <div className="flex justify-between py-1 border-b border-border/30">
                    <span className="text-muted-foreground">দাগ নম্বর:</span>
                    <span className="font-bold text-foreground">{plotRecord.plotNo}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-border/30">
                    <span className="text-muted-foreground">জমির শ্রেণী:</span>
                    <span className="font-bold text-emerald-400">{plotRecord.classification || "অজ্ঞাত"}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-border/30">
                    <span className="text-muted-foreground">মোট জমির পরিমাণ:</span>
                    <span className="font-bold text-foreground">
                      {plotRecord.totalAreaAcre || "0"} একর ({plotRecord.totalAreaSatak || "0"} শতক)
                    </span>
                  </div>
                </CardContent>
              </Card>

              {/* Cadastral Map Preview (only if this plot has an available map) */}
              {result.svgMap && (
                <Card className="border-border/60 overflow-hidden">
                  <CardHeader className="py-2.5 px-3 bg-muted/30 border-b border-border/40">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-xs flex items-center gap-1.5 font-bold">
                        <Map className="h-3.5 w-3.5 text-emerald-500" />
                        ক্যাডাস্ট্রাল ডিজিটাল নকশা (দাগ নং {plotRecord.plotNo})
                      </CardTitle>
                      <Badge variant="outline" className="text-[10px] text-emerald-400 border-emerald-500/30">
                        GIS Vector
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="p-3 bg-white flex flex-col items-center justify-center rounded-b-xl">
                    <div
                      className="w-full flex items-center justify-center [&>svg]:max-w-full [&>svg]:h-auto text-black"
                      dangerouslySetInnerHTML={{ __html: result.svgMap }}
                    />
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        )}

        {/* Khatian Record View */}
        {result.recordType === "khatian" && khatianRecord && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Plots Table (2 cols) */}
            <div className="lg:col-span-2 space-y-4">
              <Card className="border-border/60">
                <CardHeader className="py-3 px-4 border-b border-border/40">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Layers className="h-4 w-4 text-emerald-500" />
                      খতিয়ানের অধীনে দাগের তালিকা (Plots List)
                    </CardTitle>
                    <Badge variant="secondary" className="text-xs">
                      মোট দাগ: {khatianRecord.plots?.length || 0} টি
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-muted/50 text-muted-foreground uppercase text-[10px] tracking-wider">
                        <tr>
                          <th className="py-2.5 px-3 text-center">#</th>
                          <th className="py-2.5 px-3 text-center">দাগ নং</th>
                          <th className="py-2.5 px-3">জমির শ্রেণী</th>
                          <th className="py-2.5 px-3 text-right">দাগের মোট পরিমাণ</th>
                          <th className="py-2.5 px-3 text-right">অংশ</th>
                          <th className="py-2.5 px-3 text-right">অংশের পরিমাণ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/40">
                        {(!khatianRecord.plots || khatianRecord.plots.length === 0) ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-muted-foreground">
                              কোনো দাগের বিবরণ পাওয়া যায়নি
                            </td>
                          </tr>
                        ) : (
                          khatianRecord.plots.map((p, idx) => (
                            <tr key={idx} className="hover:bg-muted/30 transition-colors">
                              <td className="py-2.5 px-3 text-center text-muted-foreground">{idx + 1}</td>
                              <td className="py-2.5 px-3 text-center font-bold text-rose-500">{p.plotNo || "-"}</td>
                              <td className="py-2.5 px-3 font-semibold text-emerald-400">{p.classification || "-"}</td>
                              <td className="py-2.5 px-3 text-right font-mono">{p.totalArea || p.totalLand || "-"}</td>
                              <td className="py-2.5 px-3 text-right font-mono">{p.share || "-"}</td>
                              <td className="py-2.5 px-3 text-right font-bold text-foreground">
                                {p.shareArea || p.shareLand || "-"} শতক
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Khatian Rayat Info (1 col) */}
            <div className="space-y-4">
              <Card className="border-border/60">
                <CardHeader className="py-3 px-4 border-b border-border/40">
                  <CardTitle className="text-xs uppercase tracking-wider text-muted-foreground">
                    রায়ত ও খতিয়ানের বিবরণ
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4 space-y-3 text-xs">
                  <div className="flex justify-between py-1 border-b border-border/30">
                    <span className="text-muted-foreground">রায়তের নাম:</span>
                    <span className="font-bold text-foreground">{String(khatianRecord.ownerName || "-").replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, " ").replace(/\s+/g, " ").trim() || "-"}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-border/30">
                    <span className="text-muted-foreground">পিতা/স্বামীর নাম:</span>
                    <span className="font-medium text-foreground">{khatianRecord.fatherOrHusband || "-"}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-border/30">
                    <span className="text-muted-foreground">ঠিকানা:</span>
                    <span className="font-medium text-foreground">{khatianRecord.address || "-"}</span>
                  </div>
                  <div className="flex justify-between py-1 border-b border-border/30">
                    <span className="text-muted-foreground">রায়তের ধরন:</span>
                    <span className="font-semibold text-blue-400">{khatianRecord.ownerType || "ব্যক্তি"}</span>
                  </div>
                  <div className={`flex justify-between py-1 ${khatianRecord.creationDate && khatianRecord.creationDate !== '-' ? 'border-b border-border/30' : ''}`}>
                    <span className="text-muted-foreground">মোট জমির পরিমাণ:</span>
                    <span className="font-bold text-emerald-400">{khatianRecord.totalLand || "0 একর"}</span>
                  </div>
                  {khatianRecord.creationDate && khatianRecord.creationDate !== '-' && (
                    <div className="flex justify-between py-1">
                      <span className="text-muted-foreground">খতিয়ান তৈরির তারিখ:</span>
                      <span className="font-bold text-amber-400">{khatianRecord.creationDate}</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-r from-blue-950 via-slate-900 to-indigo-950 p-5 rounded-2xl border border-blue-900/40 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="h-12 w-12 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <Compass className="h-7 w-7" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl md:text-2xl font-bold tracking-tight text-white">বাংলার ভূমি (Banglarbhumi)</h1>
              <Badge variant="success" className="text-[11px] font-semibold">Live GIS Map</Badge>
            </div>
            <p className="text-xs md:text-sm text-slate-300">
              খতিয়ান ও দাগের তথ্য সার্চ, ডিজিটাল ক্যাডাস্ট্রাল ভেক্টর ম্যাপ এবং অফিশিয়াল A4 স্লিপ জেনারেশন
            </p>
          </div>
        </div>

        {/* Live Citizen Session Badge & OTP action */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full border bg-background/30 backdrop-blur-md text-xs">
            <span className={`h-2.5 w-2.5 rounded-full ${sessionStatus.isLoggedIn ? "bg-emerald-500 animate-pulse" : "bg-amber-500"}`} />
            <span className="font-medium text-slate-200">
              {sessionStatus.isLoggedIn ? `সেশন সক্রিয় (${sessionStatus.username || "Citizen"})` : "সেশন এক্সপায়ার (OTP প্রয়োজন)"}
            </span>
          </div>
          <Button size="sm" variant="outline" className="text-xs h-8 gap-1.5 border-blue-500/30 text-blue-300 hover:text-white" onClick={handleRequestOtp}>
            <KeyRound className="h-3.5 w-3.5" />
            লগইন OTP
          </Button>
        </div>
      </div>

      {/* Main Search Panel */}
      <Card className="border-border/60 shadow-lg">
        <CardHeader className="pb-3 border-b border-border/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Search className="h-4 w-4 text-emerald-500" />
                জমির রেকর্ড অনুসন্ধান
              </CardTitle>
              <CardDescription>স্মার্ট সার্চ বা সরাসরি ড্রপডাউন নির্বাচন করে দাগ অথবা খতিয়ানের তথ্য বের করুন</CardDescription>
            </div>

            {/* Mode Switch Tabs */}
            <div className="flex rounded-lg bg-muted p-1">
              <button
                type="button"
                onClick={() => setActiveTab("smart")}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                  activeTab === "smart" ? "bg-emerald-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>স্মার্ট সার্চ (One-Line)</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("dropdown")}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                  activeTab === "dropdown" ? "bg-emerald-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <ListFilter className="h-3.5 w-3.5" />
                <span>স্ট্যান্ডার্ড সিলেকশন</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab("history"); loadHistory(); }}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                  activeTab === "history" ? "bg-emerald-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Database className="h-3.5 w-3.5" />
                <span>অনুসন্ধান রেকর্ড ({historyTotal})</span>
              </button>
              <button
                type="button"
                onClick={() => { setActiveTab("tracker"); loadApplications(); }}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-all flex items-center gap-1.5 ${
                  activeTab === "tracker" ? "bg-emerald-600 text-white shadow-sm" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                <span>আবেদন ট্র্যাকার ({appsTotal})</span>
              </button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-5">
          {/* Smart Search Mode */}
          {activeTab === "smart" && (
            <form onSubmit={handleSmartSearch} className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={smartQuery}
                    onChange={(e) => setSmartQuery(e.target.value)}
                    placeholder="মৌজা, জে.এল. ও দাগ/খতিয়ান লিখুন (উদাঃ Pingla jl 15 plot 316/531 বা Dujipur plot 74/596)"
                    className="pl-9 h-10 text-sm"
                  />
                </div>
                <Button type="submit" disabled={loading} className="bg-emerald-600 hover:bg-emerald-700 text-white h-10 px-6 font-semibold">
                  {loading ? <RefreshCw className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
                  অনুসন্ধান করুন
                </Button>
              </div>

              {/* Sample Quick Chips & Live Toggle */}
              <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
                <div className="flex items-center gap-1.5 flex-wrap text-xs text-muted-foreground">
                  <span>দ্রুত পরীক্ষা করুন:</span>
                  {[
                    "Pingla jl 15 plot 316/531",
                    "Dujipur plot 74/596",
                    "Pingla jl 15 khatian 450",
                    "Birbhum khayrasole jl 78 dag 218"
                  ].map((sample, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setSmartQuery(sample)
                      }}
                      className="px-2 py-0.5 rounded-md bg-blue-500/10 text-blue-400 border border-blue-500/20 hover:bg-blue-500/20 transition-all font-mono text-[11px]"
                    >
                      {sample}
                    </button>
                  ))}
                </div>

                <label className="flex items-center gap-1.5 cursor-pointer text-xs select-none text-slate-300 hover:text-white">
                  <input
                    type="checkbox"
                    checked={forceLive}
                    onChange={(e) => setForceLive(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500/30 h-3.5 w-3.5"
                  />
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className={`h-2 w-2 rounded-full ${forceLive ? 'bg-rose-500 animate-pulse' : 'bg-slate-500'}`} />
                    <span>সরাসরি লাইভ পোর্টাল থেকে আনুন</span>
                  </span>
                </label>
              </div>
            </form>
          )}

          {/* Standard Dropdown Mode */}
          {activeTab === "dropdown" && (
            <form onSubmit={handleDropdownSearch} className="space-y-4">
              {/* Type Toggle, Sort Order & Live Option */}
              <div className="flex items-center justify-between pb-2 flex-wrap gap-3">
                <div className="flex items-center gap-3 flex-wrap">
                  <div className="flex items-center gap-3 bg-muted/20 px-2.5 py-1.5 rounded-lg border border-border/40">
                    <span className="text-xs font-semibold text-muted-foreground">রেকর্ড টাইপ:</span>
                    <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                      <input
                        type="radio"
                        name="stype"
                        checked={searchType === "plot"}
                        onChange={() => { setSearchType("plot"); setResult(null); }}
                        className="accent-emerald-600"
                      />
                      দাগের তথ্য (Plot)
                    </label>
                    <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer">
                      <input
                        type="radio"
                        name="stype"
                        checked={searchType === "khatian"}
                        onChange={() => { setSearchType("khatian"); setResult(null); }}
                        className="accent-emerald-600"
                      />
                      খতিয়ানের তথ্য (Khatian)
                    </label>
                  </div>

                  <div className="flex items-center gap-3 bg-muted/20 px-2.5 py-1.5 rounded-lg border border-border/40">
                    <span className="text-xs font-semibold text-muted-foreground">তালিকার ক্রম:</span>
                    <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer hover:text-emerald-400">
                      <input
                        type="radio"
                        name="sortOrder"
                        checked={sortOrder === "code"}
                        onChange={() => setSortOrder("code")}
                        className="accent-emerald-600"
                      />
                      কোড অনুযায়ী (Code Wise)
                    </label>
                    <label className="flex items-center gap-1.5 text-xs font-medium cursor-pointer hover:text-emerald-400">
                      <input
                        type="radio"
                        name="sortOrder"
                        checked={sortOrder === "name"}
                        onChange={() => setSortOrder("name")}
                        className="accent-emerald-600"
                      />
                      নাম অনুযায়ী (Name Wise)
                    </label>
                  </div>
                </div>

                <label className="flex items-center gap-1.5 cursor-pointer text-xs select-none text-slate-300 hover:text-white">
                  <input
                    type="checkbox"
                    checked={forceLive}
                    onChange={(e) => setForceLive(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500/30 h-3.5 w-3.5"
                  />
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className={`h-2 w-2 rounded-full ${forceLive ? 'bg-rose-500 animate-pulse' : 'bg-slate-500'}`} />
                    <span>সরাসরি লাইভ পোর্টাল থেকে আনুন</span>
                  </span>
                </label>
              </div>

              {/* Dropdowns */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-semibold mb-1 block">জেলা (District)</label>
                  <select
                    className="w-full h-9 rounded-md border border-input bg-background/50 px-3 text-xs"
                    value={selectedDist}
                    onChange={(e) => handleDistrictChange(e.target.value)}
                  >
                    <option value="">-- জেলা নির্বাচন করুন --</option>
                    {sortedDistricts.map((d) => {
                      const code = String(d.dcode).padStart(2, "0")
                      const name = d.eng_dname || d.uni_dname || d.districtName || `District ${d.dcode}`
                      const label = sortOrder === "code" ? `[ ${code} ] ${name}` : `${name} [ ${code} ]`
                      return (
                        <option key={d.dcode} value={d.dcode}>
                          {label}
                        </option>
                      )
                    })}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold mb-1 block">ব্লক (Block)</label>
                  <select
                    className="w-full h-9 rounded-md border border-input bg-background/50 px-3 text-xs disabled:opacity-50"
                    disabled={!selectedDist}
                    value={selectedBlock}
                    onChange={(e) => handleBlockChange(e.target.value)}
                  >
                    <option value="">-- ব্লক নির্বাচন করুন --</option>
                    {sortedBlocks.map((b) => {
                      const code = b.blockKey?.bcode || b.bcode || ""
                      const status = (b as any).update_status || "NEW"
                      const fullCode = String(code).includes("_") ? code : `${code}_${status}`
                      const paddedCode = String(code).replace(/_.*$/, "").padStart(2, "0")
                      const name = b.eng_bname || b.uni_bname || b.blockName || `Block ${code}`
                      const label = sortOrder === "code" ? `[ ${paddedCode} ] ${name}` : `${name} [ ${paddedCode} ]`
                      return (
                        <option key={fullCode} value={fullCode}>
                          {label}
                        </option>
                      )
                    })}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold mb-1 block">মৌজা ও জে.এল. (Mouza)</label>
                  <select
                    className="w-full h-9 rounded-md border border-input bg-background/50 px-3 text-xs disabled:opacity-50"
                    disabled={!selectedBlock}
                    value={selectedMouza}
                    onChange={(e) => setSelectedMouza(e.target.value)}
                  >
                    <option value="">-- মৌজা ও জে.এল. নির্বাচন করুন --</option>
                    {sortedMouzas.map((m) => {
                      const rawCode = String(m.moucode || m.jlNo || "").replace(/\D/g, "")
                      const code = rawCode.padStart(3, "0")
                      const rawName = m.mouName || m.mouzaName || `Mouza ${rawCode}`
                      const cleanName = rawName.replace(/^\[\s*\d+\s*\]\s*/, "").trim()
                      const label = sortOrder === "code" ? `[ ${code} ] ${cleanName}` : `${cleanName} [ ${code} ]`
                      return (
                        <option key={m.moucode} value={m.moucode}>
                          {label}
                        </option>
                      )
                    })}
                  </select>
                </div>
              </div>

              {/* Input for Plot or Khatian */}
              {searchType === "plot" ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs font-semibold mb-1 block">দাগ নং (Plot No)</label>
                    <Input
                      placeholder="উদাঃ 316 বা 74"
                      value={plotNo}
                      onChange={(e) => setPlotNo(e.target.value)}
                      className="h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold mb-1 block">বাটা দাগ নং (Bata No - ঐচ্ছিক)</label>
                    <Input
                      placeholder="উদাঃ 531 বা 596"
                      value={bataNo}
                      onChange={(e) => setBataNo(e.target.value)}
                      className="h-9 text-xs"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="text-xs font-semibold mb-1 block">খতিয়ান নং (Khatian No)</label>
                  <Input
                    placeholder="উদাঃ 450 বা 120"
                    value={khatianNo}
                    onChange={(e) => setKhatianNo(e.target.value)}
                    className="h-9 text-xs max-w-sm"
                  />
                </div>
              )}

              <Button type="submit" disabled={loading} className="bg-emerald-600 hover:bg-emerald-700 text-white h-9 px-5 text-xs font-semibold">
                {loading ? <RefreshCw className="h-3.5 w-3.5 animate-spin mr-2" /> : <Search className="h-3.5 w-3.5 mr-2" />}
                রেকর্ড অনুসন্ধান করুন
              </Button>
            </form>
          )}

          {/* Saved Records History Mode */}
          {activeTab === "history" && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder="দাগ নং, খতিয়ান নং, মৌজা বা জেলা দিয়ে খুঁজুন..."
                    value={historySearch}
                    onChange={(e) => {
                      setHistorySearch(e.target.value)
                      loadHistory(e.target.value)
                    }}
                    className="pl-9 h-9 text-xs"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-xs bg-slate-800 text-slate-300 border-slate-700 py-1">
                    মোট সংরক্ষিত: {historyTotal} টি রেকর্ড {historyRecords.length > 0 && historyRecords.length < historyTotal && `(প্রদর্শিত: ${historyRecords.length})`}
                  </Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => loadHistory(historySearch, true)}
                    disabled={historyLoading}
                    className="h-8 text-xs gap-1.5"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${historyLoading ? "animate-spin" : ""}`} />
                    রিফ্রেশ
                  </Button>
                </div>
              </div>

              {historyLoading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-muted-foreground">
                  <RefreshCw className="h-6 w-6 text-emerald-500 animate-spin" />
                  <p className="text-xs">সংরক্ষিত রেকর্ড লোড হচ্ছে...</p>
                </div>
              ) : historyRecords.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground border border-dashed rounded-lg">
                  <Database className="h-10 w-10 mx-auto text-slate-600 mb-2" />
                  <p className="text-sm font-medium">কোনো সংরক্ষিত রেকর্ড পাওয়া যায়নি</p>
                  <p className="text-xs text-slate-500 mt-1">
                    স্মার্ট সার্চ বা ড্রপডাউন দিয়ে অনুসন্ধান করলে স্বয়ংক্রিয়ভাবে এখানে তালিকা তৈরি হবে
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-md border border-border/60">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-muted/60 text-muted-foreground uppercase text-[10px] tracking-wider font-semibold">
                      <tr>
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">রেকর্ড টাইপ</th>
                        <th className="py-2.5 px-3">দাগ / খতিয়ান নং</th>
                        <th className="py-2.5 px-3">মৌজা ও জে.এল.</th>
                        <th className="py-2.5 px-3">জেলা ও ব্লক</th>
                        <th className="py-2.5 px-3">বিবরণ / রায়ত</th>
                        <th className="py-2.5 px-3">সর্বশেষ আপডেট</th>
                        <th className="py-2.5 px-3 text-right">অ্যাকশন</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {historyRecords.map((item, index) => (
                        <tr
                          key={item.id}
                          className="hover:bg-muted/30 cursor-pointer transition-colors"
                          onClick={() => handleSelectHistoryRecord(item)}
                        >
                          <td className="py-2.5 px-3 font-mono text-muted-foreground">{index + 1}</td>
                          <td className="py-2.5 px-3">
                            <Badge
                              variant="outline"
                              className={`text-[10px] py-0 px-2 font-bold ${
                                item.recordType === "plot"
                                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                  : "bg-blue-500/10 text-blue-400 border-blue-500/30"
                              }`}
                            >
                              {item.recordType === "plot" ? "দাগ" : "খতিয়ান"}
                            </Badge>
                          </td>
                          <td className="py-2.5 px-3 font-bold text-foreground">
                            {item.queryNumber}
                          </td>
                          <td className="py-2.5 px-3">
                            <span className="font-medium text-slate-200">{item.mouzaName || "-"}</span>
                            {item.jlNo && <span className="text-muted-foreground"> (JL: {item.jlNo})</span>}
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground">
                            {item.blockName || "-"}, {item.districtName || "-"}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-300">{String(item.ownerSummary || "-").replace(/[\s।,–\-_]*(?:ব্যক্তি|ব্যাক্তি|byakti)[\s।,–\-_]*/gi, " ").replace(/\s+/g, " ").trim() || "-"}</div>
                            <div className="text-[11px] text-muted-foreground">{item.totalLand}</div>
                            {item.creationDate && (
                              <div className="text-[10px] text-amber-400 font-medium">
                                তৈরির তারিখ: {item.creationDate}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                            {new Date(item.updatedAt).toLocaleDateString("bn-BD")}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={(e) => handleDownloadPdfForItem(item, e)}
                                disabled={itemPdfDownloading === item.id}
                                className="h-7 w-7 p-0 text-blue-400 border-blue-500/30 hover:bg-blue-500/10 hover:text-blue-300 rounded-lg flex items-center justify-center"
                                title="অফিশিয়াল A4 PDF ডাউনলোড করুন"
                                aria-label="অফিশিয়াল A4 PDF ডাউনলোড করুন"
                              >
                                {itemPdfDownloading === item.id ? (
                                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <FileDown className="h-3.5 w-3.5" />
                                )}
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleSelectHistoryRecord(item)}
                                className="h-7 w-7 p-0 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/10 hover:text-emerald-300 rounded-lg flex items-center justify-center"
                                title="রেকর্ডের বিস্তারিত বিবরণ দেখুন"
                                aria-label="রেকর্ডের বিস্তারিত বিবরণ দেখুন"
                              >
                                <Eye className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={(e) => handleDeleteHistory(item.id, e)}
                                className="h-7 w-7 p-0 text-rose-400 border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-300 rounded-lg flex items-center justify-center"
                                title="ক্যাশ থেকে মুছুন"
                                aria-label="ক্যাশ থেকে মুছুন"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Infinite Scroll Sentinel & Auto-Load Indicator */}
                <div ref={historySentinelRef} className="py-4 flex flex-col items-center justify-center gap-2">
                  {historyLoadingMore && (
                    <div className="flex items-center gap-2 text-xs text-emerald-400 bg-emerald-500/10 px-4 py-2 rounded-full border border-emerald-500/20">
                      <RefreshCw className="h-4 w-4 animate-spin text-emerald-400" />
                      <span>স্ক্রোল করে আরও রেকর্ড লোড হচ্ছে... ({historyRecords.length} / {historyTotal})</span>
                    </div>
                  )}
                  {!historyHasMore && historyRecords.length > 0 && historyRecords.length >= historyTotal && (
                    <p className="text-[11px] text-muted-foreground/80 flex items-center gap-1.5 py-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500/70" />
                      সর্বমোট {historyTotal} টি রেকর্ডের সবগুলো লোড হয়েছে
                    </p>
                  )}
                  {historyHasMore && !historyLoadingMore && !historyLoading && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={loadMoreHistory}
                      className="text-xs text-muted-foreground hover:text-foreground h-7 gap-1"
                    >
                      <RefreshCw className="h-3 w-3" />
                      আরও ৫০টি রেকর্ড লোড করুন ({historyRecords.length} / {historyTotal})
                    </Button>
                  )}
                </div>
              </>
            )}
            </div>
          )}

          {/* Applications Tracker Mode */}
          {activeTab === "tracker" && (
            <div className="space-y-4">
              {/* Tracker Stats Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                <div className="p-3 rounded-xl border border-border/60 bg-muted/20 flex flex-col justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">মোট আবেদন</span>
                  <span className="text-xl font-bold text-foreground mt-1">{appsSummary.total || 0}</span>
                </div>
                <div className="p-3 rounded-xl border border-amber-500/30 bg-amber-500/5 flex flex-col justify-between">
                  <span className="text-[11px] font-medium text-amber-400 flex items-center gap-1">
                    <Clock className="h-3 w-3" /> অপেক্ষারত (Pending)
                  </span>
                  <span className="text-xl font-bold text-amber-300 mt-1">{appsSummary.pending || 0}</span>
                </div>
                <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 flex flex-col justify-between">
                  <span className="text-[11px] font-medium text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="h-3 w-3" /> স্বাক্ষরিত ও ডেলিভার্ড
                  </span>
                  <span className="text-xl font-bold text-emerald-300 mt-1">{appsSummary.delivered || 0}</span>
                </div>
                <div className="p-3 rounded-xl border border-rose-500/30 bg-rose-500/5 flex flex-col justify-between">
                  <span className="text-[11px] font-medium text-rose-400 flex items-center gap-1">
                    <AlertTriangle className="h-3 w-3" /> বাতিল (Rejected)
                  </span>
                  <span className="text-xl font-bold text-rose-300 mt-1">{appsSummary.rejected || 0}</span>
                </div>
                <div className="p-3 rounded-xl border border-blue-500/30 bg-blue-500/5 flex flex-col justify-between">
                  <span className="text-[11px] font-medium text-blue-400 flex items-center gap-1">
                    <CheckCheck className="h-3 w-3" /> আজকের ডেলিভারি
                  </span>
                  <span className="text-xl font-bold text-blue-300 mt-1">{appsSummary.delivered_today || 0}</span>
                </div>
              </div>

              {/* Search, Filter and Manual Trigger Bar */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
                <div className="flex items-center gap-2 flex-1">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                    <Input
                      placeholder="URN, মোবাইল নম্বর, বা মৌজা দিয়ে খুঁজুন..."
                      value={appsSearch}
                      onChange={(e) => {
                        setAppsSearch(e.target.value)
                        loadApplications(e.target.value, appsStatusFilter)
                      }}
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                  <select
                    value={appsStatusFilter}
                    onChange={(e) => {
                      setAppsStatusFilter(e.target.value)
                      loadApplications(appsSearch, e.target.value)
                    }}
                    className="h-8 rounded-md border border-input bg-background/50 px-2.5 text-xs font-medium"
                  >
                    <option value="ALL">সকল স্ট্যাটাস</option>
                    <option value="PENDING">অপেক্ষারত (PENDING)</option>
                    <option value="DELIVERED">স্বাক্ষরিত ও ডেলিভার্ড (DELIVERED)</option>
                    <option value="REJECTED">বাতিল (REJECTED)</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => loadApplications()}
                    disabled={appsLoading}
                    className="h-8 text-xs gap-1.5"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${appsLoading ? "animate-spin" : ""}`} />
                    রিফ্রেশ
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleRunTrackerNow}
                    disabled={trackerRunning}
                    className="h-8 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs"
                  >
                    <Zap className={`h-3.5 w-3.5 ${trackerRunning ? "animate-spin" : ""}`} />
                    <span>এখনই ট্র্যাকার চালান</span>
                  </Button>
                </div>
              </div>

              {/* Applications List Table */}
              {appsLoading ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-muted-foreground">
                  <RefreshCw className="h-6 w-6 text-emerald-500 animate-spin" />
                  <p className="text-xs">আবেদন তালিকা লোড হচ্ছে...</p>
                </div>
              ) : applications.length === 0 ? (
                <div className="py-12 text-center text-muted-foreground border border-dashed rounded-lg">
                  <FileCheck2 className="h-10 w-10 mx-auto text-slate-600 mb-2" />
                  <p className="text-sm font-medium">কোনো RoR বা PI আবেদন পাওয়া যায়নি</p>
                  <p className="text-xs text-slate-500 mt-1">
                    গ্রাহক যখন হোয়াটসঅ্যাপে বা সিস্টেমে RoR / PI আবেদন করবেন, স্বয়ংক্রিয়ভাবে এখানে তালিকাভুক্ত হবে
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-md border border-border/60">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-muted/60 text-muted-foreground uppercase text-[10px] tracking-wider font-semibold">
                      <tr>
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">URN / আবেদন নং</th>
                        <th className="py-2.5 px-3">সার্ভিস</th>
                        <th className="py-2.5 px-3">গ্রাহকের ফোন</th>
                        <th className="py-2.5 px-3">আবেদনকারী</th>
                        <th className="py-2.5 px-3">মৌজা ও জে.এল.</th>
                        <th className="py-2.5 px-3">খতিয়ান / দাগ</th>
                        <th className="py-2.5 px-3">স্ট্যাটাস</th>
                        <th className="py-2.5 px-3">আবেদনের তারিখ</th>
                        <th className="py-2.5 px-3 text-right">অ্যাকশন ও PDF</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40">
                      {applications.map((app, index) => {
                        const isDelivered = app.status === "DELIVERED"
                        const isSigned = app.status === "SIGNED"
                        const isRejected = app.status === "REJECTED"
                        const isPending = !isDelivered && !isSigned && !isRejected

                        return (
                          <tr key={app.id} className="hover:bg-muted/30 transition-colors">
                            <td className="py-2.5 px-3 font-mono text-muted-foreground">{index + 1}</td>
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5 font-mono font-bold text-foreground">
                                <span>{app.urn}</span>
                                <button
                                  type="button"
                                  onClick={(e) => handleCopyText(app.urn, "URN", e)}
                                  className="text-muted-foreground hover:text-foreground transition-colors"
                                  title="URN কপি করুন"
                                >
                                  <Copy className="h-3 w-3" />
                                </button>
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <Badge
                                variant="outline"
                                className={`text-[10px] py-0 px-2 font-bold ${
                                  app.service_type === "PI"
                                    ? "bg-purple-500/10 text-purple-400 border-purple-500/30"
                                    : "bg-blue-500/10 text-blue-400 border-blue-500/30"
                                }`}
                              >
                                {app.service_type === "PI" ? "দাগের তথ্য (PI)" : (app.service_type === "PLM" ? "প্লট ম্যাপ" : "পর্চা (RoR)")}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-3">
                              <a
                                href={`https://wa.me/${String(app.customer_phone).replace(/\D/g, '')}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-slate-300 hover:text-emerald-400 hover:underline"
                                title="হোয়াটসঅ্যাপে মেসেজ পাঠান"
                              >
                                <Phone className="h-3 w-3 text-emerald-500" />
                                +{app.customer_phone}
                              </a>
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-200">{app.applicant_name || "-"}</div>
                              {app.guardian_name && (
                                <div className="text-[10px] text-muted-foreground">পিতা/অভিভাবক: {app.guardian_name}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-medium text-slate-200">{app.mouza_name || "-"}</span>
                              {app.jl_no && <span className="text-muted-foreground"> (JL: {app.jl_no})</span>}
                              {app.block_name && <div className="text-[10px] text-muted-foreground">{app.block_name}</div>}
                            </td>
                            <td className="py-2.5 px-3 font-semibold text-foreground">
                              {app.khatian_or_plot || "-"}
                            </td>
                            <td className="py-2.5 px-3">
                              {isDelivered && (
                                <Badge variant="outline" className="bg-emerald-500/15 text-emerald-400 border-emerald-500/40 text-[10px] py-0.5 px-2 gap-1 font-bold">
                                  <CheckCircle2 className="h-3 w-3" /> ডেলিভার্ড
                                </Badge>
                              )}
                              {isSigned && (
                                <Badge variant="outline" className="bg-green-500/15 text-green-400 border-green-500/40 text-[10px] py-0.5 px-2 gap-1 font-bold">
                                  <Check className="h-3 w-3" /> স্বাক্ষরিত
                                </Badge>
                              )}
                              {isPending && (
                                <Badge variant="outline" className="bg-amber-500/15 text-amber-400 border-amber-500/40 text-[10px] py-0.5 px-2 gap-1 font-semibold">
                                  <Clock className="h-3 w-3 text-amber-400" /> অপেক্ষারত
                                </Badge>
                              )}
                              {isRejected && (
                                <Badge variant="outline" className="bg-rose-500/15 text-rose-400 border-rose-500/40 text-[10px] py-0.5 px-2 gap-1 font-bold">
                                  <AlertTriangle className="h-3 w-3" /> বাতিল
                                </Badge>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-muted-foreground whitespace-nowrap">
                              <div>{app.applied_at ? new Date(app.applied_at).toLocaleDateString("bn-BD") : "-"}</div>
                              {app.check_count > 0 && (
                                <div className="text-[10px] text-slate-500">{app.check_count} বার চেক করা হয়েছে</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-end gap-1.5">
                                {(isDelivered || isSigned || app.hasPdf) ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={(e) => handleDownloadSignedPdf(app.urn, e)}
                                    disabled={itemPdfDownloading === app.urn}
                                    className="h-7 px-2.5 text-xs text-emerald-400 border-emerald-500/40 hover:bg-emerald-500/10 hover:text-emerald-300 gap-1 font-bold shadow-xs"
                                    title="অফিশিয়াল ডিজিটালি স্বাক্ষরিত PDF ডাউনলোড করুন"
                                  >
                                    {itemPdfDownloading === app.urn ? (
                                      <RefreshCw className="h-3 w-3 animate-spin mr-0.5" />
                                    ) : (
                                      <Download className="h-3.5 w-3.5 mr-0.5" />
                                    )}
                                    স্বাক্ষরিত PDF
                                  </Button>
                                ) : (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={(e) => handleCheckSingleUrn(app.urn, e)}
                                    disabled={checkingUrn === app.urn}
                                    className="h-7 px-2 text-xs text-amber-400 border-amber-500/40 hover:bg-amber-500/10 hover:text-amber-300 gap-1"
                                    title="এখনই BL&LRO পোর্টালে সাইন হয়েছে কিনা চেক করুন"
                                  >
                                    <RefreshCw className={`h-3 w-3 mr-0.5 ${checkingUrn === app.urn ? "animate-spin" : ""}`} />
                                    লাইভ চেক
                                  </Button>
                                )}

                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={(e) => handleOpenSendSignedWa(app, e)}
                                  className="h-7 px-2 text-xs text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10"
                                  title="গ্রাহকের হোয়াটসঅ্যাপে পাঠান"
                                >
                                  <Send className="h-3.5 w-3.5" />
                                </Button>

                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={(e) => handleDeleteApplication(app.id, e)}
                                  className="h-7 px-2 text-xs text-rose-400 hover:text-rose-300 hover:bg-rose-500/10"
                                  title="ট্র্যাকার থেকে মুছুন"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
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
            </div>
          )}
        </CardContent>
      </Card>

      {/* Loading state indicator */}
      {loading && (
        <Card className="border-border/60">
          <CardContent className="py-12 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="h-8 w-8 text-emerald-500 animate-spin" />
            <p className="text-sm font-medium text-muted-foreground">
              বাংলার ভূমি পোর্টাল থেকে লাইভ রেকর্ড এবং ক্যাডাস্ট্রাল ম্যাপ সংগ্রহ করা হচ্ছে...
            </p>
          </CardContent>
        </Card>
      )}

      {/* Results View */}
      {result && !loading && (
        <div id="banglarbhumi-results-view" className="space-y-6 animate-in fade-in duration-300">
          {/* Action Ribbon & Location Summary */}
          <Card className="border-emerald-500/30 bg-emerald-950/10">
            <CardContent className="p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="success" className="text-xs px-2.5 py-0.5 font-bold">
                    {result.recordType === "plot" ? `দাগ নং ${plotRecord?.plotNo}` : `খতিয়ান নং ${khatianRecord?.khatianNo}`}
                  </Badge>
                  {result.isFromCache ? (
                    <Badge variant="outline" className="text-xs bg-amber-500/10 text-amber-300 border-amber-500/30 gap-1 py-0.5 font-medium">
                      <Database className="h-3 w-3" />
                      সংরক্ষিত রেকর্ড {result.savedAt ? `(আপডেট: ${new Date(result.savedAt).toLocaleDateString("bn-BD")} ${new Date(result.savedAt).toLocaleTimeString("bn-BD", { hour: "2-digit", minute: "2-digit" })})` : ''}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-xs bg-emerald-500/10 text-emerald-400 border-emerald-500/30 gap-1.5 py-0.5 font-medium">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                      লাইভ রেকর্ড (সরকারি সার্ভার)
                    </Badge>
                  )}
                  <span className="text-xs font-semibold text-slate-300">
                    জেলা: {result.location.districtName || "-"} | ব্লক: {result.location.blockName || "-"}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground">
                  মৌজা: <b className="text-foreground">{result.location.mouzaName || "-"}</b>
                  {result.location.jlNo && <> (জে.এল. নং <b>{result.location.jlNo}</b>)</>}
                </div>
              </div>

              {/* Action Buttons: Live Refresh, PDF, Print, WhatsApp */}
              <div className="flex items-center gap-2 flex-wrap">
                {result.isFromCache && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleLiveRefresh}
                    disabled={loading}
                    className="h-8 text-xs gap-1.5 border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/10"
                    title="সরকারি পোর্টাল থেকে সরাসরি নতুন লাইভ রেকর্ড রিফ্রেশ করুন"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                    লাইভ রিফ্রেশ
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleDownloadPdf}
                  disabled={pdfDownloading}
                  className="h-8 text-xs gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" />
                  A4 PDF স্লিপ
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handlePrintPdf}
                  className="h-8 text-xs gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5" />
                  প্রিন্ট
                </Button>
                <Button
                  size="sm"
                  variant="whatsapp"
                  onClick={() => setWaModalOpen(true)}
                  className="h-8 text-xs gap-1.5"
                >
                  <Send className="h-3.5 w-3.5" />
                  WhatsApp-এ পাঠান
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setRecordDetailModalOpen(true)}
                  className="h-8 text-xs gap-1.5 text-blue-400 hover:text-blue-300 hover:bg-blue-500/10 border-blue-500/40"
                  title="পপআপ উইন্ডো / বটম শীটে দেখুন"
                >
                  <Eye className="h-3.5 w-3.5" />
                  পপআপে দেখুন
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Render Detail Cards in Inline View */}
          {renderDetailCards(false)}
        </div>
      )}

      {/* Responsive Bottom Sheet (Mobile) & Centered Modal (Desktop) for Quick Record View */}
      {recordDetailModalOpen && result && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end md:justify-center md:items-center bg-black/80 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setRecordDetailModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="রেকর্ডের বিস্তারিত বিবরণ"
        >
          {/* Modal / Bottom Sheet Surface */}
          <div
            className="w-full md:max-w-5xl max-h-[92vh] md:max-h-[88vh] flex flex-col bg-slate-900 border-t md:border border-slate-700/80 rounded-t-3xl md:rounded-2xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom-8 md:zoom-in-95 duration-250 text-foreground"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Mobile Drag Pill */}
            <div
              className="md:hidden pt-3 pb-1 flex justify-center cursor-pointer select-none"
              onClick={() => setRecordDetailModalOpen(false)}
            >
              <div className="w-12 h-1.5 rounded-full bg-slate-600/80" />
            </div>

            {/* Modal Header */}
            <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-border/60 bg-slate-900/95 backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-3 sticky top-0 z-10 shrink-0">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge variant="success" className="text-xs px-2.5 py-0.5 font-bold">
                    {result.recordType === "plot" ? `দাগ নং ${plotRecord?.plotNo}` : `খতিয়ান নং ${khatianRecord?.khatianNo}`}
                  </Badge>
                  {result.isFromCache ? (
                    <Badge variant="outline" className="text-xs bg-amber-500/10 text-amber-300 border-amber-500/30 gap-1 py-0.5 font-medium">
                      <Database className="h-3 w-3" />
                      সংরক্ষিত রেকর্ড {result.savedAt ? `(${new Date(result.savedAt).toLocaleDateString("bn-BD")})` : ''}
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-xs bg-emerald-500/10 text-emerald-400 border-emerald-500/30 gap-1.5 py-0.5 font-medium">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                      লাইভ রেকর্ড
                    </Badge>
                  )}
                  <span className="text-xs font-semibold text-slate-300">
                    জেলা: {result.location.districtName || "-"} | ব্লক: {result.location.blockName || "-"}
                  </span>
                </div>
                <div className="text-xs text-muted-foreground">
                  মৌজা: <b className="text-foreground">{result.location.mouzaName || "-"}</b>
                  {result.location.jlNo && <> (জে.এল. নং <b>{result.location.jlNo}</b>)</>}
                </div>
              </div>

              {/* Action Buttons & Close Icon */}
              <div className="flex items-center gap-1.5 flex-wrap justify-between sm:justify-end">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {result.isFromCache && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleLiveRefresh}
                      disabled={loading}
                      className="h-8 text-xs gap-1 border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/10"
                      title="সরকারি পোর্টাল থেকে সরাসরি নতুন লাইভ রেকর্ড রিফ্রেশ করুন"
                    >
                      <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
                      <span className="hidden xs:inline">লাইভ </span>রিফ্রেশ
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleDownloadPdf}
                    disabled={pdfDownloading}
                    className="h-8 text-xs gap-1"
                  >
                    <Download className="h-3 w-3" />
                    A4 PDF
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handlePrintPdf}
                    className="h-8 text-xs gap-1 hidden sm:inline-flex"
                  >
                    <Printer className="h-3 w-3" />
                    প্রিন্ট
                  </Button>
                  <Button
                    size="sm"
                    variant="whatsapp"
                    onClick={() => setWaModalOpen(true)}
                    className="h-8 text-xs gap-1"
                  >
                    <Send className="h-3 w-3" />
                    WhatsApp
                  </Button>
                </div>

                {/* Close Button */}
                <button
                  type="button"
                  onClick={() => setRecordDetailModalOpen(false)}
                  className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition-colors ml-1"
                  aria-label="বন্ধ করুন"
                  title="বন্ধ করুন (Esc)"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Modal Body with internal smooth scrolling */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1">
              {renderDetailCards(true)}
            </div>

            {/* Modal Footer Note & Option to View Inline */}
            <div className="px-4 py-2.5 bg-slate-950/70 border-t border-border/40 flex items-center justify-between text-[11px] text-muted-foreground shrink-0">
              <span className="hidden sm:inline">কীবোর্ডের <kbd className="px-1.5 py-0.5 text-[10px] bg-slate-800 rounded border border-slate-700">Esc</kbd> অথবা বাইরে ট্যাপ করে বন্ধ করতে পারেন</span>
              <button
                type="button"
                onClick={() => {
                  setRecordDetailModalOpen(false)
                  setTimeout(() => {
                    const el = document.getElementById("banglarbhumi-results-view")
                    if (el) el.scrollIntoView({ behavior: "smooth" })
                  }, 100)
                }}
                className="text-emerald-400 hover:underline flex items-center gap-1 ml-auto"
              >
                <span>পেজের নিচে সম্পূর্ণ দেখুন</span>
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OTP Modal */}
      {otpModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <Card className="w-full max-w-md border-border/80 shadow-2xl">
            <CardHeader className="pb-3 border-b border-border/40">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-emerald-500" />
                  বাংলার ভূমি লগইন OTP
                </CardTitle>
                <button
                  type="button"
                  onClick={() => setOtpModalOpen(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <CardDescription>
                রেজিস্টার্ড সিটিজেন মোবাইলে প্রাপ্ত ৪ বা ৬ সংখ্যার OTP লিখুন
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <Input
                type="text"
                placeholder="OTP কোড লিখুন"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                maxLength={6}
                className="text-center font-mono tracking-widest text-lg h-11"
              />
              <div className="flex gap-2 justify-end">
                <Button variant="outline" size="sm" onClick={() => setOtpModalOpen(false)}>
                  বাতিল
                </Button>
                <Button
                  size="sm"
                  disabled={otpSubmitting}
                  onClick={handleSubmitOtp}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  {otpSubmitting ? <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Check className="h-3.5 w-3.5 mr-1.5" />}
                  যাচাই ও লগইন করুন
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* WhatsApp Send Modal */}
      {waModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <Card className="w-full max-w-md border-border/80 shadow-2xl">
            <CardHeader className="pb-3 border-b border-border/40">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2 text-emerald-400">
                  <Send className="h-4 w-4" />
                  WhatsApp-এ অফিশিয়াল স্লিপ পাঠান
                </CardTitle>
                <button
                  type="button"
                  onClick={() => setWaModalOpen(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <CardDescription>
                গ্রাহকের মোবাইল নম্বরে সরাসরি এই রেকর্ডের অফিসিয়াল A4 PDF স্লিপ চলে যাবে
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div>
                <label className="text-xs font-semibold mb-1 block">গ্রাহকের মোবাইল নম্বর (১০ সংখ্যা)</label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs text-muted-foreground font-mono">+91</span>
                  <Input
                    type="tel"
                    placeholder="9876543210"
                    value={waPhone}
                    onChange={(e) => setWaPhone(e.target.value)}
                    className="pl-11 h-9 text-xs"
                    maxLength={10}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold mb-1 block">প্রেরক হোয়াটসঅ্যাপ সেশন</label>
                <select
                  className="w-full h-9 rounded-md border border-input bg-background/50 px-3 text-xs"
                  value={selectedWaSess}
                  onChange={(e) => setSelectedWaSess(e.target.value)}
                >
                  <option value="auto">যেকোনো সক্রিয় সেশন (Auto)</option>
                  {waSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex gap-2 justify-end pt-2">
                <Button variant="outline" size="sm" onClick={() => setWaModalOpen(false)}>
                  বাতিল
                </Button>
                <Button
                  size="sm"
                  variant="whatsapp"
                  disabled={waSending}
                  onClick={handleSendWhatsApp}
                >
                  {waSending ? <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Send className="h-3.5 w-3.5 mr-1.5" />}
                  এখনই পাঠান
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Signed RoR / PI WhatsApp Send Modal */}
      {signedWaModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <Card className="w-full max-w-md border-border/80 shadow-2xl">
            <CardHeader className="pb-3 border-b border-border/40">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base flex items-center gap-2 text-emerald-400">
                  <Send className="h-4 w-4" />
                  ডিজিটাল স্বাক্ষরিত কপি WhatsApp-এ পাঠান
                </CardTitle>
                <button
                  type="button"
                  onClick={() => setSignedWaModalOpen(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <CardDescription>
                আবেদন URN: <span className="font-mono font-bold text-foreground">{signedWaUrn}</span>-এর মূল স্বাক্ষরিত PDF গ্রাহকের WhatsApp-এ পাঠানো হবে
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <div>
                <label className="text-xs font-semibold mb-1 block">গ্রাহকের মোবাইল নম্বর (১০ সংখ্যা)</label>
                <div className="relative">
                  <span className="absolute left-3 top-2.5 text-xs text-muted-foreground font-mono">+91</span>
                  <Input
                    type="tel"
                    placeholder="9876543210"
                    value={signedWaPhone}
                    onChange={(e) => setSignedWaPhone(e.target.value)}
                    className="pl-11 h-9 text-xs"
                    maxLength={10}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold mb-1 block">প্রেরক হোয়াটসঅ্যাপ সেশন</label>
                <select
                  className="w-full h-9 rounded-md border border-input bg-background/50 px-3 text-xs"
                  value={selectedWaSess}
                  onChange={(e) => setSelectedWaSess(e.target.value)}
                >
                  <option value="auto">যেকোনো সক্রিয় সেশন (Auto)</option>
                  {waSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex gap-2 justify-end pt-2">
                <Button variant="outline" size="sm" onClick={() => setSignedWaModalOpen(false)}>
                  বাতিল
                </Button>
                <Button
                  size="sm"
                  variant="whatsapp"
                  disabled={signedWaSending}
                  onClick={handleSendSignedPdfToWa}
                >
                  {signedWaSending ? <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Send className="h-3.5 w-3.5 mr-1.5" />}
                  এখনই পাঠান
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
export default Banglarbhumi

