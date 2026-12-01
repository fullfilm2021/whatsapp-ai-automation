import { useState, useEffect } from "react"
import {
  GraduationCap,
  Users,
  FileText,
  Send,
  Sparkles,
  Search,
  Upload,
  Clock,
  CheckCircle2,
  RefreshCw,
  AlertCircle,
  Tag,
  Check,
  Smartphone,
  CheckCheck,
  FileUp,
  X,
  Database,
  ExternalLink,
  Shield,
  Layers,
  ChevronRight,
  Ticket,
  Calendar,
  Edit3,
  BookOpen,
  Shuffle
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface JobTag {
  id: string | number
  tag_name: string
  tag_color?: string
  total_candidates?: number
  total_files?: number
}

interface Candidate {
  id: string | number
  name: string
  mobile: string
  job_tag_id?: string | number
}

interface NoticeFile {
  id: string | number
  original_filename: string
  stored_filename?: string
  file_path?: string
  uploaded_at?: string
  file_exists?: boolean
}

export function OfficeAlerts() {
  const [dbConnected, setDbConnected] = useState(false)
  const [tags, setTags] = useState<JobTag[]>([])
  const [activeTag, setActiveTag] = useState<JobTag | null>(null)
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [tagFiles, setTagFiles] = useState<NoticeFile[]>([])
  const [selectedFile, setSelectedFile] = useState<NoticeFile | null>(null)
  const [customFile, setCustomFile] = useState<File | null>(null)

  // Sessions
  const [sessions, setSessions] = useState<any[]>([])
  const [activeSession, setActiveSession] = useState("")

  // Broadcast Composer State
  const [noticeMessage, setNoticeMessage] = useState("")
  const [candidateSearch, setCandidateSearch] = useState("")
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<Set<string | number>>(new Set())
  const [delayMin, setDelayMin] = useState(3)
  const [delayMax, setDelayMax] = useState(7)

  const [loadingTags, setLoadingTags] = useState(false)
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [broadcasting, setBroadcasting] = useState(false)
  const [previewSeed, setPreviewSeed] = useState(0)

  // AI Generator Modal
  const [showAiModal, setShowAiModal] = useState(false)
  const [aiJobTitle, setAiJobTitle] = useState("")
  const [aiNoticeType, setAiNoticeType] = useState("admit")
  const [aiDetails, setAiDetails] = useState("")
  const [aiLanguage, setAiLanguage] = useState("bn")
  const [generatingAi, setGeneratingAi] = useState(false)

  useEffect(() => {
    loadStatusAndSessions()
    loadTags()
  }, [])

  useEffect(() => {
    if (activeTag) {
      loadTagDetails(activeTag.id)
      setAiJobTitle(activeTag.tag_name)
    }
  }, [activeTag])

  const loadStatusAndSessions = async () => {
    try {
      const res = await api.get("/office-alerts/status")
      const d = res.data?.data || res.data || {}
      setDbConnected(Boolean(d.database))

      const sessList = d.onlineSessions || d.allSessions || []
      if (Array.isArray(sessList) && sessList.length > 0) {
        setSessions(sessList)
        const firstConnected = sessList.find((s: any) => s.isConnected || String(s.status).toUpperCase() === "CONNECTED")
        setActiveSession(firstConnected ? firstConnected.sessionId : sessList[0].sessionId)
      } else {
        // Fallback to /sessions
        const fallbackRes = await api.get("/sessions")
        const fList = fallbackRes.data?.sessions || fallbackRes.data || []
        setSessions(fList)
        if (fList.length > 0) {
          setActiveSession(fList[0].session_id || fList[0].id)
        }
      }
    } catch (e) {}
  }

  const loadTags = async () => {
    setLoadingTags(true)
    try {
      const res = await api.get("/office-alerts/tags")
      const list = res.data?.data || res.data || []
      setTags(Array.isArray(list) ? list : [])
      if (list.length > 0 && !activeTag) {
        setActiveTag(list[0])
      }
    } catch (err: any) {
      toast.error("Failed to load job tags")
    } finally {
      setLoadingTags(false)
    }
  }

  const loadTagDetails = async (tagId: string | number) => {
    setLoadingCandidates(true)
    setLoadingFiles(true)
    try {
      const [candRes, filesRes] = await Promise.allSettled([
        api.get(`/office-alerts/candidates?tagId=${tagId}`),
        api.get(`/office-alerts/tags/${tagId}/files`),
      ])

      if (candRes.status === "fulfilled") {
        const cands = candRes.value.data?.data || candRes.value.data || []
        setCandidates(cands)
        setSelectedCandidateIds(new Set(cands.map((c: any) => c.id)))
      }

      if (filesRes.status === "fulfilled") {
        const fls = filesRes.value.data?.data || filesRes.value.data || []
        setTagFiles(fls)
        if (fls.length > 0) setSelectedFile(fls[0])
        else setSelectedFile(null)
      }
    } catch (e) {
    } finally {
      setLoadingCandidates(false)
      setLoadingFiles(false)
    }
  }

  // Template Applicator
  const applyTemplate = (type: string) => {
    const examName = activeTag ? activeTag.tag_name : "{exam_name}"
    let msg = ""

    if (type === "admit") {
      msg = `*অ্যাডমিট কার্ড ডাউনলোড শুরু হয়েছে*\n\nনমস্কার {name},\nআপনার আবেদন করা *${examName}* পরীক্ষার অফিশিয়াল অ্যাডমিট কার্ড দেওয়া শুরু হয়েছে।\n\n• *পরীক্ষার নাম:* ${examName}\n• *পরীক্ষার তারিখ:* বিজ্ঞপ্তি অনুযায়ী\n• *ডাউনলোড লিংক:* অফিশিয়াল পোর্টাল থেকে ডাউনলোড করতে পারেন অথবা আমাদের সেন্টারে এসে প্রিন্ট করে নিতে পারেন।\n\n[তথ্য] বিস্তারিত পরীক্ষা সংক্রান্ত তথ্য ও সময়সূচী সাথে দেওয়া PDF নোটিশে দেওয়া রয়েছে।\n\nধন্যবাদান্তে,\n*অভিনন্দন ই-সার্ভিসেস*`
    } else if (type === "exam_date") {
      msg = `*জরুরী পরীক্ষার তারিখ ও নোটিশ*\n\nনমস্কার {name},\n*${examName}* সংক্রান্ত নতুন অফিশিয়াল পরীক্ষার তারিখ ও নির্দেশিকা বিজ্ঞপ্তি প্রকাশিত হয়েছে।\n\n• *পরীক্ষার বিষয়:* ${examName}\n• *বিজ্ঞপ্তির তারিখ:* {date}\n\n[তথ্য] পরীক্ষার ভেন্যু, রিপোর্টিং টাইম এবং অন্যান্য নিয়মাবলী জানতে সাথে যুক্ত অফিশিয়াল PDF ফাইলটি ভালো করে দেখে নিন।\n\nপরীক্ষার জন্য শুভকামনা রইলো!\n*অভিনন্দন ই-সার্ভিসেস*`
    } else if (type === "edit_window") {
      msg = `*জরুরী ফর্ম সংশোধন / Application Edit Notice*\n\nনমস্কার {name},\n*${examName}* পরীক্ষার ফর্ম এডিট/কারেকশন উইন্ডো ওপেন হয়েছে।\n\n• আপনার ফর্মে যদি ছবি, স্বাক্ষর বা কোনো তথ্যে ভুল থাকে, তবে অবিলম্বে তা সংশোধন করে নিন। নির্দিষ্ট সময়ের পর আর পরিবর্তন করা যাবে না।\n\n[তথ্য] সংশোধনের নিয়মাবলী সাথে দেওয়া অফিশিয়াল নোটিশে রয়েছে।\n\nধন্যবাদান্তে,\n*অভিনন্দন ই-সার্ভিসেস*`
    } else if (type === "syllabus") {
      msg = `*অফিশিয়াল পরীক্ষার নিয়ম ও সিলেবাস নোটিশ*\n\nনমস্কার {name},\n*${examName}* সংক্রান্ত বিস্তারিত পরীক্ষা পদ্ধতি, নম্বর বিভাজন ও সিলেবাসের অফিশিয়াল পিডিএফ সাথে যুক্ত করা হলো।\n\n[তথ্য] নিজের সুবিধার জন্য ফাইলটি ডাউনলোড করে সেভ করে রাখুন।\n\nধন্যবাদান্তে,\n*অভিনন্দন ই-সার্ভিসেস*`
    }

    setNoticeMessage(msg)
  }

  const insertPlaceholder = (placeholder: string) => {
    setNoticeMessage((prev) => prev + placeholder)
  }

  // AI Generation
  const handleGenerateAiNotice = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!aiJobTitle.trim()) {
      toast.error("Please enter a job or exam title")
      return
    }

    setGeneratingAi(true)
    try {
      const res = await api.post("/office-alerts/generate-notice", {
        jobTitle: aiJobTitle.trim(),
        noticeType: aiNoticeType,
        details: aiDetails.trim(),
        language: aiLanguage,
      })
      const text = res.data?.data?.notice || res.data?.notice || ""
      if (text) {
        setNoticeMessage(text)
        setShowAiModal(false)
        toast.success("AI exam notice generated successfully!")
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to generate AI notice")
    } finally {
      setGeneratingAi(false)
    }
  }

  // Client-Side Spintax Parser
  const parseSpintax = (text: string) => {
    if (!text) return ""
    const spinRegex = /\{([^{}]+)\}/g
    let prev
    let result = text
    let iters = 0
    do {
      prev = result
      result = result.replace(spinRegex, (match, choices) => {
        if (choices.includes("|")) {
          const parts = choices.split("|")
          return parts[Math.floor(Math.random() * parts.length)].trim()
        }
        return match
      })
      iters++
    } while (result !== prev && iters < 15)
    return result
  }

  // Candidate Selection Controls
  const toggleSelectAllCandidates = (checked: boolean) => {
    if (checked) {
      setSelectedCandidateIds(new Set(candidates.map((c) => c.id)))
    } else {
      setSelectedCandidateIds(new Set())
    }
  }

  const toggleCandidate = (id: string | number) => {
    setSelectedCandidateIds((prev) => {
      const next = new Set(prev)
      const numId = Number(id)
      const strId = String(id)
      if (next.has(id) || (!isNaN(numId) && next.has(numId)) || next.has(strId)) {
        next.delete(id)
        if (!isNaN(numId)) next.delete(numId)
        next.delete(strId)
      } else {
        next.add(id)
      }
      return next
    })
  }

  // Launch Broadcast Dispatcher
  const handleStartBroadcast = async () => {
    if (!activeSession) {
      toast.error("Please select an active WhatsApp session")
      return
    }

    // Match candidates by direct id, string id, or number id
    let targetCandidates = candidates.filter((c) =>
      selectedCandidateIds.has(c.id) ||
      selectedCandidateIds.has(String(c.id)) ||
      (!isNaN(Number(c.id)) && selectedCandidateIds.has(Number(c.id)))
    )

    // Fallback if all candidates are selected
    if (targetCandidates.length === 0 && selectedCandidateIds.size > 0) {
      if (selectedCandidateIds.size === candidates.length) {
        targetCandidates = [...candidates]
      }
    }

    if (targetCandidates.length === 0) {
      toast.error("Please select at least one candidate")
      return
    }
    if (!noticeMessage.trim() && !selectedFile && !customFile) {
      toast.error("Please provide a message or attach a PDF notice file")
      return
    }

    const confirmed = await modalConfirm({
      title: "Launch Exam Notice Broadcast",
      message: `Launch exam notice broadcast to ${targetCandidates.length} candidate(s) using session "${activeSession}"?`,
      type: "info",
      confirmText: "Launch Broadcast",
    })
    if (!confirmed) return

    setBroadcasting(true)
    try {
      if (customFile) {
        // Send multipart form data
        const formData = new FormData()
        formData.append("sessionId", activeSession)
        formData.append("candidates", JSON.stringify(targetCandidates))
        formData.append("message", noticeMessage.trim())
        if (activeTag) formData.append("tagId", String(activeTag.id))
        formData.append("minDelay", String(delayMin))
        formData.append("maxDelay", String(delayMax))
        formData.append("noticeFile", customFile)

        await api.postForm("/office-alerts/broadcast", formData)
      } else {
        await api.post("/office-alerts/broadcast", {
          sessionId: activeSession,
          candidates: targetCandidates,
          message: noticeMessage.trim(),
          tagId: activeTag ? activeTag.id : null,
          fileId: selectedFile ? selectedFile.id : null,
          storedFilename: selectedFile ? selectedFile.stored_filename : null,
          originalFilename: selectedFile ? selectedFile.original_filename : null,
          minDelay: delayMin,
          maxDelay: delayMax,
        })
      }

      toast.success(`Exam notice broadcast dispatched to ${targetCandidates.length} candidates!`)
    } catch (err: any) {
      toast.error(err.message || "Broadcast dispatch failed")
    } finally {
      setBroadcasting(false)
    }
  }

  // Filtered Candidates
  const filteredCandidates = candidates.filter((c) => {
    const q = candidateSearch.toLowerCase().trim()
    return !q || c.name.toLowerCase().includes(q) || c.mobile.includes(q)
  })

  // Preview Message with dynamic Spintax rotation
  const getRenderedPreview = () => {
    if (previewSeed < 0) return ""
    if (!noticeMessage.trim()) return "Your message preview will appear here in real-time..."
    const sampleName = candidates.length > 0 ? candidates[0].name : "Candidate Name"
    const sampleExam = activeTag ? activeTag.tag_name : "WBP Constable 2026"
    const interpolated = noticeMessage
      .replace(/\{name\}/gi, sampleName)
      .replace(/\{candidate_name\}/gi, sampleName)
      .replace(/\{exam_name\}/gi, sampleExam)
      .replace(/\{date\}/gi, new Date().toLocaleDateString("en-GB"))
    return parseSpintax(interpolated)
  }

  // Summary counts
  let totalAllCandidates = 0
  let totalAllFiles = 0
  tags.forEach((t) => {
    totalAllCandidates += Number(t.total_candidates || 0)
    totalAllFiles += Number(t.total_files || 0)
  })

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-extrabold tracking-tight text-foreground flex items-center gap-2">
              <GraduationCap className="w-6 h-6 text-amber-500" /> Office Job & Exam Alerts
            </h1>
            <Badge
              variant="outline"
              className={`text-xs px-2.5 py-0.5 rounded-full flex items-center gap-1.5 ${
                dbConnected
                  ? "border-primary/40 text-primary bg-primary/10"
                  : "border-amber-500/40 text-amber-500 bg-amber-500/10"
              }`}
            >
              <Database className="w-3 h-3" />
              {dbConnected ? "Portal DB Connected" : "DB Reconnecting"}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            Broadcast official examination notices, admit cards, and syllabus alerts to registered candidates.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={handleStartBroadcast}
            disabled={broadcasting}
            className="font-semibold rounded-full gap-1.5 shadow-sm text-xs bg-primary text-primary-foreground"
          >
            {broadcasting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            {broadcasting ? "Broadcasting..." : "Launch Broadcast"}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              loadStatusAndSessions()
              loadTags()
              if (activeTag) loadTagDetails(activeTag.id)
            }}
            className="rounded-full gap-1.5 text-xs"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Total Job Tags
            </span>
            <div className="text-2xl font-extrabold text-amber-500 mt-1">{tags.length}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center border border-amber-500/20">
            <Tag className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Target Candidates
            </span>
            <div className="text-2xl font-extrabold text-primary mt-1">{selectedCandidateIds.size}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
            <Users className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Notice Files
            </span>
            <div className="text-2xl font-extrabold text-rose-500 mt-1">{tagFiles.length}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center border border-rose-500/20">
            <FileText className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Senders Online
            </span>
            <div className="text-2xl font-extrabold text-sky-500 mt-1">{sessions.length}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-500 flex items-center justify-center border border-sky-500/20">
            <Smartphone className="w-5 h-5" />
          </div>
        </Card>
      </div>

      {/* Main 3-Column Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Column 1: Job Categories & Candidates (4 Cols) */}
        <div className="lg:col-span-4 space-y-4">
          {/* Job Tags Card */}
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-3.5 px-4 border-b border-border/40 bg-muted/20 flex flex-row items-center justify-between">
              <CardTitle className="text-xs font-bold text-foreground flex items-center gap-1.5 uppercase tracking-wider">
                <Tag className="w-3.5 h-3.5 text-amber-500" /> Exam Categories ({tags.length})
              </CardTitle>
            </CardHeader>
            <CardContent className="p-3">
              <div className="grid grid-cols-1 gap-1.5 max-h-56 overflow-y-auto pr-1">
                {tags.map((tag) => {
                  const isSelected = activeTag?.id === tag.id
                  return (
                    <div
                      key={tag.id}
                      onClick={() => setActiveTag(tag)}
                      className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                        isSelected
                          ? "border-primary/50 bg-primary/10 shadow-sm"
                          : "border-border/60 bg-card hover:border-border hover:bg-muted/20"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: tag.tag_color || "#25d366" }}
                        />
                        <span className="text-xs font-semibold text-foreground truncate">
                          {tag.tag_name}
                        </span>
                      </div>
                      <Badge variant="outline" className="text-[10px] text-muted-foreground font-mono">
                        {tag.total_candidates || 0} candidates
                      </Badge>
                    </div>
                  )
                })}
              </div>
            </CardContent>
          </Card>

          {/* Candidates Selector Card */}
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-3.5 px-4 border-b border-border/40 bg-muted/20 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-xs font-bold text-foreground flex items-center gap-1.5 uppercase tracking-wider">
                  <Users className="w-3.5 h-3.5 text-primary" /> Candidates ({selectedCandidateIds.size}/{candidates.length})
                </CardTitle>
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={candidates.length > 0 && selectedCandidateIds.size === candidates.length}
                    onChange={(e) => toggleSelectAllCandidates(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-primary focus:ring-primary accent-primary"
                  />
                  <span>Select All</span>
                </label>
              </div>

              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <Input
                  value={candidateSearch}
                  onChange={(e) => setCandidateSearch(e.target.value)}
                  placeholder="Search candidate by name or phone..."
                  className="pl-8 h-7 text-xs bg-background"
                />
              </div>
            </CardHeader>

            <CardContent className="p-3">
              <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
                {loadingCandidates ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    <RefreshCw className="w-4 h-4 animate-spin inline mr-2 text-primary" /> Loading candidates...
                  </div>
                ) : filteredCandidates.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    No candidates attached to this tag.
                  </div>
                ) : (
                  filteredCandidates.map((c) => {
                    const isChecked = selectedCandidateIds.has(c.id) ||
                      selectedCandidateIds.has(String(c.id)) ||
                      (!isNaN(Number(c.id)) && selectedCandidateIds.has(Number(c.id)))
                    return (
                      <div
                        key={c.id}
                        onClick={() => toggleCandidate(c.id)}
                        className={`p-2 rounded-lg border transition-all cursor-pointer flex items-center justify-between text-xs ${
                          isChecked
                            ? "border-primary/40 bg-primary/5"
                            : "border-border/40 bg-card hover:bg-muted/30"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleCandidate(c.id)}
                            onClick={(e) => e.stopPropagation()}
                            className="w-3.5 h-3.5 rounded text-primary focus:ring-primary accent-primary"
                          />
                          <div className="truncate">
                            <span className="font-semibold text-foreground">{c.name}</span>
                            <span className="text-muted-foreground ml-1.5 font-mono text-[11px]">
                              (+{c.mobile})
                            </span>
                          </div>
                        </div>
                        <Badge variant="outline" className="text-[10px] text-muted-foreground/60 font-mono">
                          #{c.id}
                        </Badge>
                      </div>
                    )
                  })
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Column 2: Message Composer & Notice PDF Attachment (5 Cols) */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-3.5 px-5 border-b border-border/40 bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <CardTitle className="text-xs font-bold text-foreground flex items-center gap-1.5 uppercase tracking-wider">
                <FileText className="w-3.5 h-3.5 text-primary" /> Broadcast Message Composer
              </CardTitle>

              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowAiModal(true)}
                className="h-7 text-xs border-amber-500/40 text-amber-500 hover:bg-amber-500/10 gap-1.5 rounded-full"
              >
                <Sparkles className="w-3.5 h-3.5" /> AI Generate Notice
              </Button>
            </CardHeader>

            <CardContent className="p-5 space-y-4">
              {/* WhatsApp Sender Selector */}
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                  <span>WhatsApp Sender Session</span>
                  <span className="text-[11px] text-muted-foreground font-mono">
                    {sessions.length} Available
                  </span>
                </label>
                <select
                  value={activeSession}
                  onChange={(e) => setActiveSession(e.target.value)}
                  className="w-full h-8 text-xs font-mono rounded-lg bg-background border border-border/60 px-2 text-foreground focus:outline-none focus:border-primary"
                >
                  {sessions.map((s, i) => {
                    const id = s.sessionId || s.session_id || s.id || `sess_${i}`
                    const isConn = s.isConnected || String(s.status).toUpperCase() === "CONNECTED"
                    return (
                      <option key={id} value={id}>
                        {isConn ? "●" : "○"} {s.name || id} {s.phoneNumber || s.phone_number ? `(+${s.phoneNumber || s.phone_number})` : ""}
                      </option>
                    )
                  })}
                </select>
              </div>

              {/* Template Pills */}
              <div className="space-y-1.5">
                <span className="text-[11px] text-muted-foreground font-semibold">
                  Pre-configured Quick Templates:
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => applyTemplate("admit")}
                    className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-border/60 bg-muted/20 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  >
                    <Ticket className="w-3.5 h-3.5 text-sky-400" />
                    <span>Admit Card</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTemplate("exam_date")}
                    className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-border/60 bg-muted/20 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Exam Date</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTemplate("edit_window")}
                    className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-border/60 bg-muted/20 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                    <span>Form Correction</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => applyTemplate("syllabus")}
                    className="flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border border-border/60 bg-muted/20 hover:bg-muted text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-indigo-400" />
                    <span>Syllabus PDF</span>
                  </button>
                </div>
              </div>

              {/* Message Textarea */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label className="font-semibold text-foreground">Message Body</label>
                  <div className="flex items-center gap-1 flex-wrap">
                    <button
                      type="button"
                      onClick={() => insertPlaceholder("{name}")}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted/40 hover:bg-muted text-muted-foreground"
                    >
                      +&#123;name&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertPlaceholder("{exam_name}")}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted/40 hover:bg-muted text-muted-foreground"
                    >
                      +&#123;exam_name&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertPlaceholder("{date}")}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted/40 hover:bg-muted text-muted-foreground"
                    >
                      +&#123;date&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertPlaceholder("{নমস্কার|সুপ্রভাত|হ্যালো} ")}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 font-medium"
                      title="Insert Bengali Spintax Greeting"
                    >
                      +&#123;নমস্কার|সুপ্রভাত&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertPlaceholder("{Hello|Hi|Hey} ")}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted/40 hover:bg-muted text-muted-foreground"
                      title="Insert English Spintax Greeting"
                    >
                      +&#123;Hello|Hi&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => insertPlaceholder("{ধন্যবাদান্তে|Regards}")}
                      className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted/40 hover:bg-muted text-muted-foreground"
                      title="Insert Spintax Signoff"
                    >
                      +&#123;ধন্যবাদ|Regards&#125;
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[11px] text-muted-foreground pb-0.5">
                  <span className="flex items-center gap-1 text-emerald-500 font-medium text-[10.5px]">
                    <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                    <span>Spintax Supported: <code>{"{option1|option2}"}</code> rotates per recipient to prevent spam filters.</span>
                  </span>
                </div>
                <textarea
                  value={noticeMessage}
                  onChange={(e) => setNoticeMessage(e.target.value)}
                  rows={7}
                  placeholder="Write examination alert message or select a template above..."
                  className="w-full rounded-xl bg-background border border-border/60 p-3 text-xs leading-relaxed focus:outline-none focus:border-primary font-sans"
                />
              </div>

              {/* Official Notice Files / Upload Attachment */}
              <div className="space-y-2 pt-2 border-t border-border/40">
                <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <FileUp className="w-3.5 h-3.5 text-rose-500" /> Attached Official Notice PDF
                  </span>
                  {selectedFile && (
                    <button
                      type="button"
                      onClick={() => setSelectedFile(null)}
                      className="text-[11px] text-rose-500 hover:underline"
                    >
                      Detach
                    </button>
                  )}
                </label>

                {tagFiles.length > 0 ? (
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {tagFiles.map((f) => {
                      const isSelected = selectedFile?.id === f.id
                      return (
                        <div
                          key={f.id}
                          onClick={() => setSelectedFile(f)}
                          className={`p-2 rounded-lg border transition-all cursor-pointer flex items-center justify-between text-xs ${
                            isSelected
                              ? "border-rose-500/50 bg-rose-500/10 text-foreground font-semibold"
                              : "border-border/60 bg-muted/10 hover:bg-muted/30 text-muted-foreground"
                          }`}
                        >
                          <div className="flex items-center gap-2 truncate">
                            <FileText className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                            <span className="truncate">{f.original_filename}</span>
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="p-2.5 rounded-lg border border-border/40 bg-muted/10 text-[11px] text-muted-foreground text-center">
                    No stored files on this tag. You can upload a custom PDF below.
                  </div>
                )}

                {/* Custom File Upload Option */}
                <div className="pt-1">
                  <span className="text-[11px] text-muted-foreground block mb-1">
                    Or upload a custom PDF notice file:
                  </span>
                  <Input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    onChange={(e) => setCustomFile(e.target.files?.[0] || null)}
                    className="text-xs file:bg-primary/10 file:text-primary file:border-0 file:rounded-md file:px-2 file:py-1 file:mr-2 file:font-semibold"
                  />
                  {customFile && (
                    <div className="flex items-center justify-between text-xs text-primary font-semibold mt-1">
                      <span>Attached: {customFile.name}</span>
                      <button
                        type="button"
                        onClick={() => setCustomFile(null)}
                        className="text-rose-500 hover:underline text-[11px]"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Column 3: Live WhatsApp Simulator & Dispatch Safeguards (3 Cols) */}
        <div className="lg:col-span-3 space-y-4">
          {/* WhatsApp Phone Mockup Simulator */}
          <Card className="border-border/60 shadow-sm overflow-hidden bg-slate-900/90 text-slate-100">
            <div className="p-3 bg-[#075e54] text-white flex items-center justify-between text-xs font-semibold">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>WhatsApp Preview</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPreviewSeed((s) => s + 1)}
                  title="Test Spintax randomizer rotation"
                  className="flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded-md bg-white/20 hover:bg-white/30 text-white transition-colors cursor-pointer"
                >
                  <Shuffle className="w-3 h-3" />
                  <span>Test Spintax</span>
                </button>
                <Badge variant="outline" className="text-[10px] text-white border-white/40">
                  Live Sample
                </Badge>
              </div>
            </div>

            <div className="p-3.5 min-h-[260px] bg-[radial-gradient(#1f2c34_1px,transparent_1px)] [background-size:12px_12px] bg-slate-950/60 flex flex-col justify-end">
              <div className="p-3 rounded-xl bg-[#005c4b] text-white text-xs leading-relaxed space-y-2 shadow-md">
                <div className="whitespace-pre-wrap font-sans">{getRenderedPreview()}</div>

                {(selectedFile || customFile) && (
                  <div className="p-2 rounded-lg bg-black/20 border border-white/10 flex items-center gap-2 text-[11px]">
                    <FileText className="w-4 h-4 text-rose-400 shrink-0" />
                    <span className="truncate font-semibold">
                      {selectedFile ? selectedFile.original_filename : customFile?.name}
                    </span>
                  </div>
                )}

                <div className="text-[10px] text-white/60 text-right font-mono flex items-center justify-end gap-1">
                  <span>{new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                  <CheckCheck className="w-3.5 h-3.5 text-sky-400" />
                </div>
              </div>
            </div>
          </Card>

          {/* Anti-Ban Delay Card */}
          <Card className="border-border/60 shadow-sm p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-foreground uppercase tracking-wider">
              <Shield className="w-3.5 h-3.5 text-primary" /> Anti-Ban Human Jitter
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Min Delay (sec)</span>
                <Input
                  type="number"
                  min={1}
                  max={60}
                  value={delayMin}
                  onChange={(e) => setDelayMin(Number(e.target.value))}
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <span className="text-[11px] text-muted-foreground">Max Delay (sec)</span>
                <Input
                  type="number"
                  min={2}
                  max={60}
                  value={delayMax}
                  onChange={(e) => setDelayMax(Number(e.target.value))}
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>

            <p className="text-[11px] text-muted-foreground leading-relaxed">
              Randomizes delivery intervals to protect your sender number from WhatsApp rate limit bans.
            </p>
          </Card>

          {/* Dispatch CTA Button */}
          <Button
            size="lg"
            onClick={handleStartBroadcast}
            disabled={broadcasting}
            className="w-full bg-primary text-primary-foreground font-bold text-sm shadow-md gap-2 h-11"
          >
            {broadcasting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            {broadcasting ? "Dispatching Notice..." : `Broadcast (${selectedCandidateIds.size} Candidates)`}
          </Button>
        </div>
      </div>

      {/* AI Exam Notice Generator Modal */}
      {showAiModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-4 border-b border-border flex items-center justify-between bg-muted/20">
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-500" /> AI Exam Notice Generator
              </h3>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0 rounded-full"
                onClick={() => setShowAiModal(false)}
              >
                <X className="w-4 h-4" />
              </Button>
            </div>

            <form onSubmit={handleGenerateAiNotice} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Exam / Job Title</label>
                <Input
                  value={aiJobTitle}
                  onChange={(e) => setAiJobTitle(e.target.value)}
                  placeholder="e.g. WBP Constable 2026 or Railway Group D"
                  className="text-xs"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Notice Type</label>
                  <select
                    value={aiNoticeType}
                    onChange={(e) => setAiNoticeType(e.target.value)}
                    className="w-full h-8 text-xs rounded-lg bg-background border border-border/60 px-2 text-foreground focus:outline-none focus:border-primary"
                  >
                    <option value="admit">Admit Card Release</option>
                    <option value="exam_date">Exam Date Notice</option>
                    <option value="edit_window">Correction Window</option>
                    <option value="syllabus">Syllabus & Pattern</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground">Notice Language</label>
                  <select
                    value={aiLanguage}
                    onChange={(e) => setAiLanguage(e.target.value)}
                    className="w-full h-8 text-xs rounded-lg bg-background border border-border/60 px-2 text-foreground focus:outline-none focus:border-primary"
                  >
                    <option value="bn">Bengali (বাংলা)</option>
                    <option value="en">English</option>
                    <option value="hi">Hindi (हिंदी)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Additional Details (Optional)</label>
                <Input
                  value={aiDetails}
                  onChange={(e) => setAiDetails(e.target.value)}
                  placeholder="e.g. Exam date 25th Oct, reporting time 8:30 AM"
                  className="text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/40">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAiModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={generatingAi}
                  size="sm"
                  className="bg-amber-600 hover:bg-amber-700 text-white font-semibold gap-1.5"
                >
                  {generatingAi ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  {generatingAi ? "Generating Notice..." : "Generate with Gemini AI"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
