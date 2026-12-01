import { useState, useEffect } from "react"
import { Link } from "react-router-dom"
import {
  Sparkles,
  Bot,
  FileText,
  Mic,
  Megaphone,
  ShieldCheck,
  Users,
  CheckCircle2,
  ArrowRight,
  Send,
  Smartphone,
  Zap,
  Globe,
  Star,
  Check,
  Play,
  Pause,
  HelpCircle,
  Gift,
  Download,
  Wifi,
  Printer,
  Search,
  Building2,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Terminal,
  Activity,
  CheckCheck,
  Clock,
  Layers,
  MessageSquareQuote,
  LogIn,
  LayoutDashboard,
  Menu,
  X,
  Code2,
  Sliders,
  Cpu,
  Coins,
  TrendingUp,
  Copy
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { isTokenValid } from "@/lib/auth"
import { useAppVersion } from "@/config/version"

export function Landing() {
  const isLoggedIn = isTokenValid()
  const appVersion = useAppVersion()
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)

  // Hero Perspective Toggle: "chat" (WhatsApp Preview) vs "code" (Developer Webhook API)
  const [heroView, setHeroView] = useState<"chat" | "code">("chat")
  const [copiedApiCode, setCopiedApiCode] = useState(false)

  // Pricing Country Toggle: 'IN' (India) or 'BD' (Bangladesh / Global)
  const [pricingCountry, setPricingCountry] = useState<"IN" | "BD">("IN")

  // Interactive ROI Calculator State
  const [dailyChats, setDailyChats] = useState<number>(300)
  
  // Interactive Voice Note Simulation
  const [isPlayingAudio, setIsPlayingAudio] = useState(false)
  const [audioProgress, setAudioProgress] = useState(42)

  // Audio wave playback loop simulation
  useEffect(() => {
    let timer: ReturnType<typeof setInterval>
    if (isPlayingAudio) {
      timer = setInterval(() => {
        setAudioProgress((prev) => (prev >= 100 ? 0 : prev + 6))
      }, 350)
    }
    return () => clearInterval(timer)
  }, [isPlayingAudio])

  const copyCode = (text: string) => {
    navigator.clipboard.writeText(text)
    setCopiedApiCode(true)
    setTimeout(() => setCopiedApiCode(false), 2000)
  }

  // Interactive Live Chat Demo State
  const [demoInput, setDemoInput] = useState("")
  const [isTyping, setIsTyping] = useState(false)
  const [demoMessages, setDemoMessages] = useState<any[]>([
    {
      id: 1,
      fromMe: false,
      text: "Hi! Can your platform automate our customer support and send instant product catalogs via WhatsApp?",
      time: "10:30 AM",
      type: "text",
    },
    {
      id: 2,
      fromMe: true,
      text: "Hello! Absolutely. Powered by Google Gemini 3.5 & 3.8 Flash, WA Platform autonomously handles customer inquiries 24/7 in English, Hindi, and Bengali, retrieving verified facts from your uploaded PDF catalogs.",
      time: "10:30 AM",
      type: "text",
    },
    {
      id: 3,
      fromMe: true,
      text: "Listen to voice note (Edge TTS AI): You can link up to 5 WhatsApp numbers with zero per-message markup.",
      time: "10:31 AM",
      type: "audio",
      duration: "0:14",
    },
  ])

  // FAQ Accordion State
  const [openFaq, setOpenFaq] = useState<number | null>(0)

  const toggleFaq = (index: number) => {
    setOpenFaq(openFaq === index ? null : index)
  }

  const handleDemoSend = (e: React.FormEvent) => {
    e.preventDefault()
    if (!demoInput.trim() || isTyping) return

    const userText = demoInput.trim()
    const userMsg = {
      id: Date.now(),
      fromMe: false,
      text: userText,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      type: "text",
    }
    setDemoMessages((prev) => [...prev, userMsg])
    setDemoInput("")
    setIsTyping(true)

    // Simulate instant Gemini 3.5 & 3.8 Flash response
    setTimeout(() => {
      let botReply = ""
      const lower = userText.toLowerCase()
      if (lower.includes("price") || lower.includes("cost") || lower.includes("plan") || lower.includes("pricing") || lower.includes("rate")) {
        botReply = "Our All-In-One Pro plan is just ₹299/month in India (or $5.00 USD/mo globally). It includes unlimited chats, Gemini AI agents, Vector RAG search, and up to 5 WhatsApp accounts!"
      } else if (lower.includes("trial") || lower.includes("free") || lower.includes("demo")) {
        botReply = "You can start your 7-Day Full Free Trial immediately with no credit card required. Setup takes under 2 minutes by scanning our high-speed QR code."
      } else if (lower.includes("feature") || lower.includes("pdf") || lower.includes("voice") || lower.includes("rag")) {
        botReply = "Our platform features PDF Vector RAG search, neural Edge TTS voice notes in native accents, anti-ban mass broadcasting, and full developer REST APIs with real-time webhooks."
      } else {
        botReply = `Thank you for your question! Our Gemini 3.5 Flash AI understood: "${userText}". It autonomously resolves queries, recommends products, and schedules appointments in real-time.`
      }

      setDemoMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          fromMe: true,
          text: botReply,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          type: "text",
        },
      ])
      setIsTyping(false)
    }, 900)
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col selection:bg-emerald-500/30 w-full max-w-full overflow-x-hidden">
      
      {/* ======================================================== */}
      {/* 1. TOP NAVBAR                                            */}
      {/* ======================================================== */}
      <header className="sticky top-0 z-50 border-b border-border/50 bg-background/85 backdrop-blur-xl pt-[env(safe-area-inset-top,0px)] w-full max-w-full">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 sm:h-18 flex items-center justify-between w-full">
          <Link to="/" className="flex items-center gap-2.5 sm:gap-3 text-decoration-none group min-h-[44px] shrink-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#25D366] via-[#128C7E] to-[#075E54] flex items-center justify-center text-white shadow-lg shadow-emerald-500/20 group-hover:scale-105 active:scale-95 transition-transform">
              <Bot className="w-6 h-6 fill-white/20" />
            </div>
            <div className="flex flex-col">
              <span className="font-extrabold text-base tracking-tight flex items-center gap-2 text-foreground font-heading">
                WA Platform
                <Link
                  to="/changelog"
                  className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-500 font-bold border border-emerald-500/30 hover:bg-emerald-500/25 transition cursor-pointer"
                  title="View Changelog"
                >
                  AI {appVersion}
                </Link>
              </span>
              <span className="text-[10px] text-muted-foreground font-medium hidden sm:inline">
                Next-Gen WhatsApp AI &amp; Automation
              </span>
            </div>
          </Link>

          <nav className="hidden lg:flex items-center gap-7 text-xs font-semibold text-muted-foreground">
            <a href="#features" className="hover:text-emerald-500 transition-colors py-2">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-emerald-500 transition-colors py-2">
              How It Works
            </a>
            <a href="#pricing" className="hover:text-emerald-500 transition-colors py-2">
              Pricing
            </a>
            <a href="#comparison" className="hover:text-emerald-500 transition-colors py-2">
              Compare
            </a>
            <a href="#faq" className="hover:text-emerald-500 transition-colors py-2">
              FAQ
            </a>
            <Link to="/api-docs" className="hover:text-emerald-500 transition-colors flex items-center gap-1 py-2">
              <Terminal className="w-3.5 h-3.5" />
              API Docs
            </Link>
            <Link to="/changelog" className="hover:text-emerald-500 transition-colors flex items-center gap-1 py-2">
              <Activity className="w-3.5 h-3.5 text-emerald-500" />
              Changelog
            </Link>
          </nav>

          {/* Action / Auth Buttons */}
          <div className="flex items-center gap-2 shrink-0">
            {isLoggedIn ? (
              <Button
                asChild
                size="sm"
                className="min-h-[44px] px-4 sm:px-5 rounded-full bg-[#25D366] hover:bg-[#20ba5a] text-black font-bold text-xs gap-1.5 shadow-md shadow-emerald-500/20 hover:shadow-emerald-500/30 active:scale-95 transition-all"
              >
                <Link to="/dashboard">
                  <LayoutDashboard className="w-4 h-4" />
                  <span>Dashboard</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </Button>
            ) : (
              <>
                {/* On mobile: compact sign-in link; on tablet/desktop: styled pill */}
                <Link
                  to="/login"
                  className="sm:hidden text-xs font-bold text-foreground/85 hover:text-foreground px-3 py-2 rounded-full border border-border/80 active:scale-95 transition-all"
                >
                  Sign In
                </Link>
                <Link
                  to="/login"
                  className="hidden sm:inline-flex min-h-[44px] text-xs font-bold text-foreground/85 hover:text-foreground px-3.5 sm:px-4 rounded-full border border-border/80 hover:border-border hover:bg-muted/40 active:scale-95 transition-all items-center gap-1.5"
                >
                  <LogIn className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Sign In</span>
                </Link>

                {/* On tablet/desktop: primary green CTA */}
                <Link
                  to="/register"
                  className="hidden sm:inline-flex min-h-[44px] bg-[#25D366] hover:bg-[#20ba5a] text-black font-bold text-xs px-4 sm:px-5 py-2 rounded-full shadow-md shadow-emerald-500/20 hover:shadow-emerald-500/30 active:scale-95 transition-all items-center gap-1.5 shrink-0"
                >
                  <span>Get Started Free</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </>
            )}

            {/* Mobile Hamburger Menu Toggle */}
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="lg:hidden w-11 h-11 rounded-xl border border-border/80 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/40 active:scale-95 transition shrink-0"
              aria-label="Toggle navigation menu"
            >
              {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Menu */}
        {isMobileMenuOpen && (
          <div className="lg:hidden border-b border-border/50 bg-background/95 backdrop-blur-2xl px-4 py-4 space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
            {/* Quick Action Buttons on Top of Drawer */}
            {!isLoggedIn && (
              <div className="grid grid-cols-2 gap-2 pb-3 border-b border-border/40">
                <Link
                  to="/login"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="min-h-[44px] rounded-xl border border-border/80 flex items-center justify-center font-bold text-xs gap-1.5 active:scale-95 transition bg-card/60 text-foreground"
                >
                  <LogIn className="w-4 h-4 text-muted-foreground" />
                  <span>Sign In</span>
                </Link>
                <Link
                  to="/register"
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="min-h-[44px] rounded-xl bg-[#25D366] text-black flex items-center justify-center font-bold text-xs gap-1.5 active:scale-95 transition shadow shadow-emerald-500/20"
                >
                  <span>Get Started</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            )}
            <nav className="flex flex-col space-y-1 text-sm font-semibold">
              <a
                href="#features"
                onClick={() => setIsMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center px-3.5 rounded-xl hover:bg-muted/60 text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all"
              >
                Features
              </a>
              <a
                href="#how-it-works"
                onClick={() => setIsMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center px-3.5 rounded-xl hover:bg-muted/60 text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all"
              >
                How It Works
              </a>
              <a
                href="#pricing"
                onClick={() => setIsMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center px-3.5 rounded-xl hover:bg-muted/60 text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all"
              >
                Pricing
              </a>
              <a
                href="#comparison"
                onClick={() => setIsMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center px-3.5 rounded-xl hover:bg-muted/60 text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all"
              >
                Compare
              </a>
              <a
                href="#faq"
                onClick={() => setIsMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center px-3.5 rounded-xl hover:bg-muted/60 text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all"
              >
                FAQ
              </a>
              <Link
                to="/api-docs"
                onClick={() => setIsMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center px-3.5 rounded-xl hover:bg-muted/60 text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all gap-2"
              >
                <Terminal className="w-4 h-4" />
                API Docs
              </Link>
              <Link
                to="/changelog"
                onClick={() => setIsMobileMenuOpen(false)}
                className="min-h-[44px] flex items-center px-3.5 rounded-xl hover:bg-muted/60 text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all gap-2"
              >
                <Activity className="w-4 h-4 text-emerald-500" />
                Changelog
              </Link>
            </nav>
          </div>
        )}
      </header>

      {/* ======================================================== */}
      {/* 2. HERO SECTION (2 COLUMNS: TEXT + LIVE PHONE MOCKUP)   */}
      {/* ======================================================== */}
      <section className="relative pt-12 pb-16 lg:pt-20 lg:pb-24 overflow-hidden border-b border-border/40">
        {/* Ambient Glow Effects */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[400px] bg-gradient-to-b from-emerald-500/15 via-teal-500/5 to-transparent blur-3xl pointer-events-none rounded-full" />
        <div className="absolute -top-32 -left-32 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center">
            
            {/* Left Column: Hero Text & CTAs */}
            <div className="lg:col-span-7 text-center lg:text-left space-y-6">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 dark:text-emerald-400 text-xs font-semibold shadow-sm max-w-full">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping shrink-0" />
                <span className="truncate">🇮🇳 India (+91) &amp; 🇧🇩 Bangladesh (+880) • 7-Day Free Trial</span>
              </div>

              <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-foreground leading-[1.15]">
                Supercharge WhatsApp with{" "}
                <span className="bg-gradient-to-r from-[#25D366] via-teal-400 to-cyan-400 bg-clip-text text-transparent">
                  Multilingual AI
                </span>{" "}
                Intelligence
              </h1>

              <p className="text-sm sm:text-base text-muted-foreground leading-relaxed max-w-2xl mx-auto lg:mx-0">
                Automate customer conversations in <strong className="text-foreground">Hindi (हिंदी)</strong>, <strong className="text-foreground">Bengali (বাংলা)</strong>, &amp; <strong className="text-foreground">English</strong>. Generate authentic neural voice notes (TTS), search verified PDF circulars with Vector RAG, and manage multiple WhatsApp numbers across South Asia effortlessly.
              </p>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-3 pt-2">
                <Button asChild size="lg" className="w-full sm:w-auto min-h-[48px] px-7 text-sm font-bold bg-[#25D366] hover:bg-[#20ba5a] text-black shadow-lg shadow-emerald-500/25 active:scale-[0.98] transition-all gap-2">
                  <Link to={isLoggedIn ? "/dashboard" : "/register"}>
                    <Sparkles className="w-4 h-4 fill-black/20" />
                    <span>{isLoggedIn ? "Go to Dashboard" : "Start 7-Day Free Trial"}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </Button>

                <Button asChild variant="outline" size="lg" className="w-full sm:w-auto min-h-[48px] px-6 text-sm font-semibold border-border hover:bg-muted/40 active:scale-[0.98] transition-all">
                  <a href="#pricing">
                    <Star className="w-4 h-4 text-amber-400 mr-2" />
                    View Plans (₹299 / $5)
                  </a>
                </Button>

                <Button asChild variant="ghost" size="lg" className="w-full sm:w-auto min-h-[48px] px-4 text-xs font-semibold text-muted-foreground hover:text-foreground active:scale-[0.98] transition-all">
                  <a href="/catalogue.pdf" target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5">
                    <Download className="w-4 h-4 text-emerald-500" />
                    Download PDF Catalogue
                  </a>
                </Button>
              </div>

              {/* Badges / Guarantees */}
              <div className="pt-2 flex flex-wrap items-center justify-center lg:justify-start gap-6 text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  No Meta Cloud Approval Needed
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  Direct Baileys Multi-Session
                </span>
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  100% Flat Monthly Billing
                </span>
              </div>
            </div>

            {/* Right Column: Interactive WhatsApp & Developer API Studio */}
            <div className="lg:col-span-5 flex flex-col items-center">
              
              {/* Studio Perspective Switcher */}
              <div className="flex items-center justify-between mb-3 w-full max-w-full sm:max-w-md px-1">
                <div className="p-1 rounded-full bg-card/90 border border-border/80 shadow-sm flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setHeroView("chat")}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all ${
                      heroView === "chat"
                        ? "bg-[#25D366] text-black font-bold shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Bot className="w-3.5 h-3.5" />
                    <span>WhatsApp UI</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHeroView("code")}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all ${
                      heroView === "code"
                        ? "bg-[#25D366] text-black font-bold shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    <span>JSON Webhook API</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 font-mono bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span>142ms Gemini Flash</span>
                </div>
              </div>

              {/* View 1: Interactive WhatsApp Mockup */}
              {heroView === "chat" ? (
                <div className="w-full max-w-full sm:max-w-md bg-[#111b21] border border-border/80 rounded-3xl shadow-2xl shadow-emerald-950/40 overflow-hidden flex flex-col h-[530px] ring-1 ring-white/10 relative">
                  
                  {/* Floating Micro-Pill (Top Accent) */}
                  <div className="absolute top-16 right-3 z-20 pointer-events-none hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/75 backdrop-blur-md border border-emerald-500/40 text-[10px] text-emerald-400 font-mono shadow-lg">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                    <span>Edge TTS Multilingual</span>
                  </div>

                  {/* WhatsApp Chat Top Header */}
                  <div className="bg-[#202c33] px-4 py-3 text-white flex items-center justify-between border-b border-white/10">
                    <div className="flex items-center gap-3">
                      <div className="relative">
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white font-bold text-sm shadow">
                          <Bot className="w-5 h-5" />
                        </div>
                        <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#202c33]" />
                      </div>
                      <div>
                        <h4 className="text-xs sm:text-sm font-bold leading-tight flex items-center gap-1.5">
                          WA Platform AI Assistant
                          <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                        </h4>
                        <p className="text-[10px] text-emerald-400 font-medium">
                          Online • Gemini 3.5 Flash
                        </p>
                      </div>
                    </div>
                    <Badge className="bg-emerald-500/20 text-emerald-400 text-[10px] border-emerald-500/30 font-mono">
                      Live Demo
                    </Badge>
                  </div>

                  {/* WhatsApp Chat Body */}
                  <div 
                    className="flex-1 p-3.5 overflow-y-auto overscroll-contain space-y-3"
                    style={{
                      backgroundColor: "#0b141a",
                      backgroundImage: "radial-gradient(#ffffff08 1px, transparent 1px)",
                      backgroundSize: "16px 16px",
                      WebkitOverflowScrolling: "touch"
                    }}
                  >
                    {demoMessages.map((m) => (
                      <div
                        key={m.id}
                        className={`flex flex-col ${m.fromMe ? "items-end" : "items-start"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-2xl p-3 text-xs shadow-md ${
                            m.fromMe
                              ? "bg-[#005c4b] text-white rounded-tr-none border border-emerald-600/30"
                              : "bg-[#202c33] text-neutral-100 rounded-tl-none border border-white/5"
                          }`}
                        >
                          {m.type === "audio" ? (
                            <div className="space-y-2">
                              <p className="text-[11px] leading-relaxed opacity-95">{m.text}</p>
                              <div className="flex items-center gap-2 pt-1 bg-black/35 px-2.5 py-1.5 rounded-xl border border-white/10">
                                <button
                                  type="button"
                                  onClick={() => setIsPlayingAudio(!isPlayingAudio)}
                                  className="w-9 h-9 rounded-full bg-emerald-500 text-black flex items-center justify-center shrink-0 hover:bg-emerald-400 active:scale-95 transition shadow-sm"
                                  aria-label={isPlayingAudio ? "Pause voice note" : "Play voice note"}
                                >
                                  {isPlayingAudio ? (
                                    <Pause className="w-4 h-4 fill-black" />
                                  ) : (
                                    <Play className="w-4 h-4 fill-black ml-0.5" />
                                  )}
                                </button>
                                <div className="flex-1 flex items-center gap-0.5">
                                  {[40, 70, 30, 90, 60, 45, 80, 50, 75, 40, 85, 30, 60, 50].map((h, i) => (
                                    <span
                                      key={i}
                                      className={`w-1 rounded-full transition-all duration-300 ${
                                        i * 7 <= audioProgress ? "bg-emerald-400 shadow-sm shadow-emerald-400/50" : "bg-white/25"
                                      }`}
                                      style={{ height: isPlayingAudio ? `${Math.min(100, h + ((audioProgress % 30) - 15))}%` : `${h}%` }}
                                    />
                                  ))}
                                </div>
                                <span className="text-[10px] text-emerald-300 font-mono font-medium">{m.duration}</span>
                              </div>
                            </div>
                          ) : (
                            <p className="leading-relaxed font-sans">{m.text}</p>
                          )}

                          <div className="flex items-center justify-end gap-1 mt-1 text-[9px] text-white/60 font-mono">
                            <span>{m.time}</span>
                            {m.fromMe && <CheckCheck className="w-3 h-3 text-emerald-400" />}
                          </div>
                        </div>
                      </div>
                    ))}

                    {/* Typing Indicator */}
                    {isTyping && (
                      <div className="flex items-center gap-1.5 bg-[#202c33] text-emerald-400 text-xs px-3 py-2 rounded-2xl w-fit rounded-tl-none shadow border border-white/5">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce" />
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.2s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-bounce [animation-delay:0.4s]" />
                        <span className="text-[10px] text-white/60 ml-1">Gemini AI is analyzing intent...</span>
                      </div>
                    )}
                  </div>

                  {/* WhatsApp Chat Input Footer */}
                  <div className="p-2.5 bg-[#202c33] border-t border-white/10 space-y-2">
                    {/* One-Tap Prompt Pills */}
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
                      {[
                        "💰 What are the plans?",
                        "🎙️ Play voice note demo",
                        "🌐 Bengali & Hindi support?",
                      ].map((pill, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => {
                            setDemoInput(pill.replace(/^[^\s]+\s/, ""))
                          }}
                          className="text-[10px] whitespace-nowrap px-2.5 py-1 rounded-full bg-[#2a3942] hover:bg-emerald-500/20 text-white/80 hover:text-emerald-300 border border-white/10 transition active:scale-95 shrink-0"
                        >
                          {pill}
                        </button>
                      ))}
                    </div>

                    <form
                      onSubmit={handleDemoSend}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={demoInput}
                        onChange={(e) => setDemoInput(e.target.value)}
                        placeholder="Type any question in English, Bengali, or Hindi..."
                        disabled={isTyping}
                        inputMode="text"
                        enterKeyHint="send"
                        autoCapitalize="sentences"
                        autoCorrect="on"
                        className="flex-1 bg-[#2a3942] text-white placeholder:text-white/40 text-base sm:text-xs px-3.5 py-2.5 rounded-xl border border-white/10 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <button
                        type="submit"
                        disabled={isTyping || !demoInput.trim()}
                        className="w-11 h-11 rounded-xl bg-[#25D366] hover:bg-[#20ba5a] active:scale-95 text-black flex items-center justify-center transition-all shrink-0 disabled:opacity-50"
                        aria-label="Send message"
                      >
                        <Send className="w-4 h-4 ml-0.5" />
                      </button>
                    </form>
                  </div>
                </div>
              ) : (
                /* View 2: Developer Code Terminal (JSON Webhook Stream) */
                <div className="w-full max-w-full sm:max-w-md bg-[#0d1117] border border-border/80 rounded-3xl shadow-2xl shadow-emerald-950/40 overflow-hidden flex flex-col h-[530px] ring-1 ring-white/10 font-mono text-xs">
                  {/* Terminal Header */}
                  <div className="bg-[#161b22] px-4 py-3 text-white flex items-center justify-between border-b border-white/10">
                    <div className="flex items-center gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="w-3 h-3 rounded-full bg-[#ff5f56]" />
                        <span className="w-3 h-3 rounded-full bg-[#ffbd2e]" />
                        <span className="w-3 h-3 rounded-full bg-[#27c93f]" />
                      </div>
                      <span className="text-[11px] text-white/70 ml-2 font-medium">
                        POST /api/v1/webhook
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        copyCode(`POST https://wa.tvgo.buzz/api/v1/messages/send
Headers: { "X-API-Key": "wa_live_sec_XXXXXXXXXX" }
Body: { "receiver": "9198300XXXXX", "message": "Automated order confirmation" }`)
                      }
                      className="flex items-center gap-1 text-[10px] text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 px-2 py-1 rounded-md border border-emerald-500/20 active:scale-95 transition"
                    >
                      {copiedApiCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedApiCode ? "Copied" : "Copy cURL"}</span>
                    </button>
                  </div>

                  {/* Terminal Code Body */}
                  <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-[#0d1117] text-neutral-300 text-[11px] leading-relaxed">
                    <div className="text-emerald-400 flex items-center gap-1.5 font-bold">
                      <Terminal className="w-3.5 h-3.5" />
                      <span>// Incoming Webhook Stream • 200 OK (42ms)</span>
                    </div>

                    <div className="p-3 rounded-xl bg-black/40 border border-white/5 space-y-1">
                      <p><span className="text-purple-400">"event"</span>: <span className="text-emerald-300">"messages.upsert"</span>,</p>
                      <p><span className="text-purple-400">"instance_id"</span>: <span className="text-amber-300">"session_in_9198300"</span>,</p>
                      <p><span className="text-purple-400">"sender"</span>: <span className="text-cyan-300">"919830012345@s.whatsapp.net"</span>,</p>
                      <p><span className="text-purple-400">"customer_message"</span>: <span className="text-neutral-200">"দাম কত এবং কীভাবে শুরু করব?"</span></p>
                    </div>

                    <div className="text-cyan-400 flex items-center gap-1.5 font-bold pt-1">
                      <Bot className="w-3.5 h-3.5" />
                      <span>// Gemini 3.5 Intent &amp; RAG Vector Resolution:</span>
                    </div>

                    <div className="p-3 rounded-xl bg-black/40 border border-emerald-500/20 space-y-1 text-emerald-300">
                      <p><span className="text-purple-400">"detected_language"</span>: <span className="text-amber-300">"bn-IN (Bengali)"</span>,</p>
                      <p><span className="text-purple-400">"decision_intent"</span>: <span className="text-emerald-300">"PRICING_PLANS_RAG"</span>,</p>
                      <p><span className="text-purple-400">"confidence_score"</span>: <span className="text-cyan-300">0.994</span>,</p>
                      <p><span className="text-purple-400">"edge_tts_voice"</span>: <span className="text-cyan-300">"bn-IN-BashkarNeural"</span>,</p>
                      <p><span className="text-purple-400">"auto_dispatched"</span>: <span className="text-emerald-400 font-bold">true</span></p>
                    </div>

                    <div className="pt-2 text-[10px] text-muted-foreground flex items-center justify-between border-t border-white/10">
                      <span>Rate Limit: 200 req/min</span>
                      <span className="text-emerald-400">REST API v2 Ready</span>
                    </div>
                  </div>
                </div>
              )}

            </div>

          </div>

          {/* Live System Status Heartbeat & Social Proof Strip */}
          <div className="mt-16 pt-8 border-t border-border/40 space-y-6">
            <div className="flex items-center justify-center">
              <div className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-1.5 rounded-full bg-card/80 border border-emerald-500/30 text-[11px] sm:text-xs text-muted-foreground shadow-sm font-mono max-w-full overflow-hidden">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                <span className="text-foreground font-semibold truncate">Live Fleet Operational</span>
                <span className="text-muted-foreground/60 hidden sm:inline">•</span>
                <span className="hidden sm:inline">Baileys Cloud Clusters Online</span>
                <span className="text-muted-foreground/60">•</span>
                <span className="text-emerald-400 font-bold shrink-0">&lt; 150ms Avg Ping</span>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-6 text-center">
              <div className="p-4 rounded-2xl bg-card/50 border border-border/60 hover:border-emerald-500/30 transition-all space-y-1">
                <div className="text-2xl sm:text-3xl font-black text-foreground font-heading">99.98%</div>
                <div className="text-[11px] sm:text-xs text-muted-foreground font-medium">Cloud WebSocket Uptime</div>
              </div>
              <div className="p-4 rounded-2xl bg-card/50 border border-border/60 hover:border-emerald-500/30 transition-all space-y-1">
                <div className="text-2xl sm:text-3xl font-black text-emerald-400 font-heading">&lt; 10s</div>
                <div className="text-[11px] sm:text-xs text-muted-foreground font-medium">Instant QR Device Pairing</div>
              </div>
              <div className="p-4 rounded-2xl bg-card/50 border border-border/60 hover:border-emerald-500/30 transition-all space-y-1">
                <div className="text-2xl sm:text-3xl font-black text-foreground font-heading">100+</div>
                <div className="text-[11px] sm:text-xs text-muted-foreground font-medium">Multilingual AI Accents</div>
              </div>
              <div className="p-4 rounded-2xl bg-card/50 border border-border/60 hover:border-emerald-500/30 transition-all space-y-1">
                <div className="text-2xl sm:text-3xl font-black text-emerald-400 font-heading">₹0</div>
                <div className="text-[11px] sm:text-xs text-muted-foreground font-medium">Zero Per-Message Tax</div>
              </div>
            </div>
          </div>

        </div>
      </section>

      {/* ======================================================== */}
      {/* 3. HOW IT WORKS (3 SIMPLE STEPS)                        */}
      {/* ======================================================== */}
      <section id="how-it-works" className="py-20 bg-muted/20 border-b border-border/40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center space-y-3 mb-14">
            <span className="text-[10px] font-bold tracking-widest uppercase px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 font-mono">
              Simple 3-Step Setup
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-foreground font-heading">
              Get Up &amp; Running in Under 2 Minutes
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-xl mx-auto">
              No complex API approvals, business credit cards, or server installations required.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 relative">
            {[
              {
                step: "1",
                title: "Register Account",
                desc: "Create your free account in seconds. Get instant access to the modern React v2 dashboard with a 7-day full trial.",
                badge: "30 Seconds",
              },
              {
                step: "2",
                title: "Connect WhatsApp",
                desc: "Open WhatsApp on your phone, go to Linked Devices, and scan the high-speed QR code. Multi-session pairing connects in under 10 seconds.",
                badge: "QR Code Scan",
              },
              {
                step: "3",
                title: "Activate AI & Scale",
                desc: "Turn on the Google Gemini 3.5/3.8 Flash AI auto-replies, upload PDF catalogs for Vector RAG, or launch anti-ban broadcast campaigns.",
                badge: "Autonomous AI",
              },
            ].map((s, idx) => (
              <div
                key={idx}
                className="relative bg-card/60 border border-border/60 hover:border-emerald-500/40 rounded-2xl p-6 sm:p-8 transition-all hover:shadow-xl backdrop-blur-sm space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-500 font-extrabold text-xl flex items-center justify-center border border-emerald-500/30 font-heading">
                    {s.step}
                  </div>
                  <Badge variant="secondary" className="text-[10px] font-mono">
                    {s.badge}
                  </Badge>
                </div>
                <h3 className="text-lg font-bold text-foreground font-heading">{s.title}</h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                  {s.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ======================================================== */}
      {/* 4. ENTERPRISE BENTO GRID 2.0                            */}
      {/* ======================================================== */}
      <section id="features" className="py-20 lg:py-24 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center space-y-3 mb-16">
          <Badge className="bg-emerald-500/10 text-emerald-500 border-emerald-500/20 text-xs font-mono uppercase tracking-wider">
            Architecture &amp; Intelligence
          </Badge>
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-foreground font-heading">
            Engineered for High-Scale Autonomous Operations
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl mx-auto leading-relaxed">
            Replace fragmented third-party bots with a single unified, ultra-low latency stack designed for South Asian languages and modern developers.
          </p>
        </div>

        {/* Bento Grid 2.0 Layout */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          
          {/* Bento Card 1 (Wide): Multilingual Gemini Engine */}
          <Card className="lg:col-span-2 bg-gradient-to-br from-card/90 via-card/50 to-emerald-950/20 border-border/80 hover:border-emerald-500/50 p-7 rounded-3xl relative overflow-hidden transition-all hover:shadow-2xl hover:shadow-emerald-950/30 flex flex-col justify-between group">
            <div className="absolute top-0 right-0 w-80 h-80 bg-emerald-500/10 blur-3xl rounded-full pointer-events-none group-hover:bg-emerald-500/15 transition-all" />
            <div className="relative z-10 space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center border border-emerald-500/30">
                  <Bot className="w-6 h-6" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold">
                    Dual-Engine Gemini 3.5 &amp; 3.8
                  </span>
                </div>
              </div>

              <div>
                <h3 className="text-xl sm:text-2xl font-black text-foreground mb-2 font-heading">
                  Zero-Shot Multilingual Conversational Intelligence
                </h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed max-w-xl">
                  Understands colloquial queries in <strong className="text-foreground">Bengali (বাংলা)</strong>, <strong className="text-foreground">Hindi (हिंदी)</strong>, and <strong className="text-foreground">English</strong>. Autonomously extracts product preferences, qualifies buyers, and schedules meetings with 150ms instant decision routing.
                </p>
              </div>

              {/* Simulated Intent Pills */}
              <div className="pt-2 flex flex-wrap items-center gap-2">
                <span className="px-3 py-1 rounded-full bg-black/40 border border-white/10 text-[11px] text-white/90 font-mono flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  Intent: BUY_PURCHASE_QUERY (99.4%)
                </span>
                <span className="px-3 py-1 rounded-full bg-black/40 border border-white/10 text-[11px] text-emerald-300 font-mono">
                  Round-Robin Multi-Key Failover
                </span>
                <span className="px-3 py-1 rounded-full bg-black/40 border border-white/10 text-[11px] text-cyan-300 font-mono">
                  0% Token Wastage
                </span>
              </div>
            </div>
          </Card>

          {/* Bento Card 2: Neural Edge TTS Voice Notes */}
          <Card className="bg-card/70 border-border/80 hover:border-emerald-500/50 p-7 rounded-3xl relative overflow-hidden transition-all hover:shadow-xl flex flex-col justify-between group">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center border border-amber-500/30">
                  <Mic className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 font-bold">
                  Audio AI
                </span>
              </div>
              <h3 className="text-lg font-bold text-foreground font-heading">
                Human-Authentic Voice Notes
              </h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Generate high-fidelity audio messages in native accents. Customers hear authentic spoken Bengali or Hindi rather than robotic text, multiplying reply rates by 4.2x.
              </p>
            </div>
            <div className="pt-4 flex items-center gap-1 text-[10px] font-mono text-amber-400">
              <Activity className="w-3.5 h-3.5 animate-pulse" />
              <span>Native Dialects • 100% Free Edge-TTS</span>
            </div>
          </Card>

          {/* Bento Card 3: PDF Vector RAG Knowledge Base */}
          <Card className="bg-card/70 border-border/80 hover:border-emerald-500/50 p-7 rounded-3xl relative overflow-hidden transition-all hover:shadow-xl flex flex-col justify-between group">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-2xl bg-purple-500/15 text-purple-500 flex items-center justify-center border border-purple-500/30">
                  <FileText className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-purple-500/10 text-purple-400 border border-purple-500/20 font-bold">
                  Vector RAG
                </span>
              </div>
              <h3 className="text-lg font-bold text-foreground font-heading">
                Zero-Hallucination Document QA
              </h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Upload your wholesale product catalogues, college admission rules, or service pricing PDFs. AI answers strictly based on verified clauses with semantic vector citations.
              </p>
            </div>
            <div className="pt-4 flex items-center gap-1.5 text-[10px] font-mono text-purple-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Multi-Document Ingestion</span>
            </div>
          </Card>

          {/* Bento Card 4: Multi-Session Cloud WhatsApp */}
          <Card className="bg-card/70 border-border/80 hover:border-emerald-500/50 p-7 rounded-3xl relative overflow-hidden transition-all hover:shadow-xl flex flex-col justify-between group">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center border border-emerald-500/30">
                  <Smartphone className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold">
                  Baileys Cloud
                </span>
              </div>
              <h3 className="text-lg font-bold text-foreground font-heading">
                Multi-Account Device Linking
              </h3>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Connect and manage up to 5 WhatsApp numbers simultaneously. No Meta Developer verification, credit cards, or per-conversation message taxes required.
              </p>
            </div>
            <div className="pt-4 flex items-center gap-1.5 text-[10px] font-mono text-emerald-400">
              <Zap className="w-3.5 h-3.5" />
              <span>&lt; 10s Instant QR Pairing</span>
            </div>
          </Card>

          {/* Bento Card 5 (Wide): Developer REST APIs & Webhooks */}
          <Card className="lg:col-span-2 bg-gradient-to-br from-card/90 via-card/50 to-teal-950/20 border-border/80 hover:border-teal-500/50 p-7 rounded-3xl relative overflow-hidden transition-all hover:shadow-2xl hover:shadow-teal-950/30 flex flex-col justify-between group">
            <div className="absolute top-0 right-0 w-80 h-80 bg-teal-500/10 blur-3xl rounded-full pointer-events-none group-hover:bg-teal-500/15 transition-all" />
            <div className="relative z-10 space-y-4">
              <div className="flex items-center justify-between">
                <div className="w-12 h-12 rounded-2xl bg-teal-500/15 text-teal-400 flex items-center justify-center border border-teal-500/30">
                  <Terminal className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-mono px-2.5 py-1 rounded-full bg-teal-500/10 text-teal-400 border border-teal-500/20 font-bold">
                  OpenAPI 3.0 &amp; Real-Time Hooks
                </span>
              </div>

              <div>
                <h3 className="text-xl sm:text-2xl font-black text-foreground mb-2 font-heading">
                  15-Character Alphanumeric REST APIs &amp; Webhooks
                </h3>
                <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed max-w-xl">
                  Plug automated WhatsApp alerts into your custom CRM, Shopify store, Laravel, Django, or Next.js backend. Receive instant webhook events for incoming messages and delivery receipts.
                </p>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-2">
                <span className="px-3 py-1 rounded-full bg-black/40 border border-white/10 text-[11px] text-white/90 font-mono">
                  cURL, Python, Node.js SDK
                </span>
                <span className="px-3 py-1 rounded-full bg-black/40 border border-white/10 text-[11px] text-teal-300 font-mono">
                  HMAC Webhook Signatures
                </span>
                <span className="px-3 py-1 rounded-full bg-black/40 border border-white/10 text-[11px] text-emerald-300 font-mono">
                  200 req / minute
                </span>
              </div>
            </div>
          </Card>

        </div>
      </section>

      {/* ======================================================== */}
      {/* 5. PRICING & INTERACTIVE ROI CALCULATOR                  */}
      {/* ======================================================== */}
      <section id="pricing" className="py-20 bg-muted/20 border-y border-border/40">
        <div className="max-w-4xl mx-auto px-4 text-center space-y-3 mb-10">
          <Badge className="bg-emerald-500/10 text-emerald-500 border-emerald-500/20 text-xs font-mono uppercase tracking-wider">
            ROI &amp; Transparent Billing
          </Badge>
          <h2 className="text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight text-foreground font-heading">
            Save Countless Hours &amp; Scale Support Effortlessly
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-xl mx-auto leading-relaxed">
            See exactly how much time and support cost WA Platform saves your business every month.
          </p>

          {/* Interactive ROI Calculator Card */}
          <div className="pt-8 max-w-2xl mx-auto text-left">
            <div className="p-6 sm:p-8 rounded-3xl bg-card/90 border border-emerald-500/40 shadow-2xl relative overflow-hidden backdrop-blur-xl">
              <div className="flex items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                    <Sliders className="w-4 h-4" />
                  </div>
                  <h4 className="font-extrabold text-sm sm:text-base text-foreground font-heading">
                    Support Savings Calculator
                  </h4>
                </div>
                <span className="text-xs font-mono px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 font-bold border border-emerald-500/20">
                  {dailyChats} chats / day
                </span>
              </div>

              {/* Slider Control */}
              <div className="space-y-2 py-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Customer Messages / Day:</span>
                  <strong className="text-foreground font-mono">{dailyChats} inquiries</strong>
                </div>
                <input
                  type="range"
                  min={50}
                  max={1500}
                  step={25}
                  value={dailyChats}
                  onChange={(e) => setDailyChats(Number(e.target.value))}
                  className="w-full h-2 bg-muted rounded-lg appearance-none cursor-pointer accent-[#25D366]"
                />
                <div className="flex justify-between text-[10px] text-muted-foreground font-mono">
                  <span>50 chats</span>
                  <span>500 chats</span>
                  <span>1,500 chats</span>
                </div>
              </div>

              {/* Dynamic ROI Metrics Output */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-5 mt-2 border-t border-border/60 text-center">
                <div className="p-3 rounded-2xl bg-black/25 border border-white/5 space-y-0.5">
                  <div className="text-xl sm:text-2xl font-black text-emerald-400 font-mono">
                    ~{Math.round((dailyChats * 3 * 26 * 0.75) / 60)} hrs
                  </div>
                  <div className="text-[10px] text-muted-foreground font-medium">Hours Saved / Month</div>
                </div>

                <div className="p-3 rounded-2xl bg-black/25 border border-white/5 space-y-0.5">
                  <div className="text-xl sm:text-2xl font-black text-foreground font-mono">
                    {pricingCountry === "IN"
                      ? `₹${(Math.round((dailyChats * 3 * 26 * 0.75) / 60) * 150).toLocaleString("en-IN")}`
                      : `$${(Math.round((dailyChats * 3 * 26 * 0.75) / 60) * 3).toLocaleString("en-US")}`}
                  </div>
                  <div className="text-[10px] text-muted-foreground font-medium">Support Cost Saved</div>
                </div>

                <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 space-y-0.5">
                  <div className="text-xl sm:text-2xl font-black text-emerald-400 font-mono">
                    &lt; 2 Days
                  </div>
                  <div className="text-[10px] text-emerald-400 font-medium">Plan Payback Period</div>
                </div>
              </div>
            </div>
          </div>

          {/* Country Currency Switcher */}
          <div className="pt-8 flex justify-center w-full">
            <div className="p-1 rounded-2xl sm:rounded-full bg-background border border-border grid grid-cols-2 sm:inline-flex gap-1 shadow-sm w-full max-w-md">
              <button
                type="button"
                onClick={() => setPricingCountry("IN")}
                className={`min-h-[44px] px-3 sm:px-5 py-2 rounded-xl sm:rounded-full text-xs font-bold active:scale-95 transition-all text-center ${
                  pricingCountry === "IN"
                    ? "bg-[#25D366] text-black shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="sm:hidden">🇮🇳 India (₹ INR)</span>
                <span className="hidden sm:inline">🇮🇳 India (₹ INR / UPI)</span>
              </button>
              <button
                type="button"
                onClick={() => setPricingCountry("BD")}
                className={`min-h-[44px] px-3 sm:px-5 py-2 rounded-xl sm:rounded-full text-xs font-bold active:scale-95 transition-all text-center ${
                  pricingCountry === "BD"
                    ? "bg-[#25D366] text-black shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <span className="sm:hidden">🇧🇩 BD &amp; Global ($)</span>
                <span className="hidden sm:inline">🇧🇩 Bangladesh &amp; Global ($ USD)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Pricing Plan Card */}
        <div className="max-w-lg mx-auto px-4">
          <Card className="border-emerald-500/50 bg-card p-7 sm:p-8 shadow-2xl relative overflow-hidden ring-1 ring-emerald-500/30">
            {/* Top Ribbon */}
            <div className="absolute top-0 right-0 bg-[#25D366] text-black text-[10px] font-extrabold px-3.5 py-1 rounded-bl-xl uppercase tracking-wider shadow">
              <Star className="w-3 h-3 inline mr-1 fill-black" />
              All-In-One Pro Plan
            </div>

            <div className="text-left space-y-6">
              <div>
                <h3 className="text-xl font-bold text-foreground font-heading">
                  Complete WhatsApp AI Suite
                </h3>
                <p className="text-xs text-muted-foreground mt-1">
                  Everything you need for automated customer support, broadcast &amp; AI agents.
                </p>
              </div>

              {/* Price display based on selected country */}
              <div className="flex items-baseline gap-2 pb-4 border-b border-border/60">
                {pricingCountry === "IN" ? (
                  <>
                    <span className="text-4xl sm:text-5xl font-black text-foreground font-heading">
                      ₹299
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">
                      / month (UPI, GPay, PhonePe, Cards)
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-4xl sm:text-5xl font-black text-foreground font-heading">
                      $5.00
                    </span>
                    <span className="text-xs text-muted-foreground font-medium">
                      / month (~৳599 BDT • PayPal, Cards, Crypto)
                    </span>
                  </>
                )}
              </div>

              {/* 7-Day Free Trial Callout */}
              <div className="p-3 bg-emerald-500/10 border border-emerald-500/25 rounded-xl text-xs text-emerald-500 font-semibold flex items-center gap-2">
                <Gift className="w-4 h-4 shrink-0" />
                <span>7-Day Full Trial Included Automatically • No Card Required</span>
              </div>

              {/* Feature Checklist */}
              <ul className="space-y-3 text-xs text-muted-foreground">
                {[
                  "Autonomous Google Gemini 3.5 & 3.8 Flash AI Sales Agent",
                  "PDF Vector Knowledge Base (Semantic Document Search)",
                  "Neural Edge TTS Voice Notes in Native Accents",
                  "Multi-Session Device Linking (Connect up to 5 WhatsApp Accounts)",
                  "Anti-Ban Mass Broadcaster with Randomized Jitter Delay",
                  "Automated Lead Capture & Customer CRM Synchronization",
                  "Full Developer REST API & Inbound Real-Time Webhooks",
                  "Zero Markup on Messages — Unlimited Chats via WhatsApp Web",
                  "24/7 Managed Cloud Server (99.9% High Availability)",
                  "Priority WhatsApp Support & Step-by-Step Video Setup Guides",
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span className="text-foreground leading-snug">{item}</span>
                  </li>
                ))}
              </ul>

              <Button
                asChild
                size="lg"
                className="w-full min-h-[48px] text-sm font-bold bg-[#25D366] hover:bg-[#20ba5a] text-black shadow-lg shadow-emerald-500/25 active:scale-[0.98] transition-all mt-4"
              >
                <Link to="/register">
                  Start 7-Day Free Trial
                  <ArrowRight className="w-4 h-4 ml-1.5" />
                </Link>
              </Button>

              <p className="text-[11px] text-center text-muted-foreground">
                Setup takes under 2 minutes • Cancel anytime in 1 click
              </p>
            </div>
          </Card>
        </div>
      </section>

      {/* ======================================================== */}
      {/* 6. HEAD-TO-HEAD MARKET COMPARISON TABLE                 */}
      {/* ======================================================== */}
      <section id="comparison" className="py-20 border-b border-border/40 bg-card/20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center space-y-3 mb-8">
            <span className="text-[10px] font-bold tracking-widest uppercase px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 font-mono">
              Market Comparison
            </span>
            <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-foreground font-heading">
              Why Businesses Switch to wa.tvgo.buzz
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-xl mx-auto">
              Compare us against traditional Meta BSPs (Wati, AiSensy, Interakt) and outdated desktop tools. See how modern businesses save 80%+ on automation costs.
            </p>
          </div>

          {/* Mobile Horizontal Scroll Indicator */}
          <div className="md:hidden flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground mb-3 font-medium">
            <ArrowRight className="w-3.5 h-3.5 text-emerald-500 animate-pulse" />
            <span>Swipe horizontally to view all features</span>
          </div>

          <div className="w-full max-w-full min-w-0 overflow-x-auto rounded-2xl border border-border bg-card shadow-2xl overscroll-x-contain" style={{ WebkitOverflowScrolling: "touch" }}>
            <table className="w-full text-left border-collapse text-xs sm:text-sm min-w-[620px]">
              <thead>
                <tr className="border-b border-border bg-muted/60 text-foreground font-semibold">
                  <th className="p-4 sm:p-5 sticky left-0 bg-muted/95 backdrop-blur-md z-20 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">Feature &amp; Capability</th>
                  <th className="p-4 sm:p-5 text-muted-foreground">Meta BSPs (Wati, AiSensy)</th>
                  <th className="p-4 sm:p-5 text-muted-foreground">Global APIs / Desktop Senders</th>
                  <th className="p-4 sm:p-5 bg-emerald-500/15 text-emerald-500 font-extrabold border-l border-r border-emerald-500/30">
                    <div className="flex items-center justify-between">
                      <span>wa.tvgo.buzz</span>
                      <Badge className="bg-[#25D366] text-black text-[9px] font-bold uppercase border-none ml-2">
                        Best Value
                      </Badge>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 text-xs sm:text-sm">
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">Monthly Base Cost</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">₹999 – ₹2,999 / mo</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">₹2,700 – ₹3,300 / mo ($39)</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    Flat ₹299 / mo ($5 USD)
                  </td>
                </tr>
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">Per-Message Markup</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">₹0.80 – ₹1.50 per chat</td>
                  <td className="p-4 sm:p-5 text-muted-foreground">Zero</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    ZERO (100% Flat Predictable)
                  </td>
                </tr>
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">Autonomous Gemini AI Agent</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ None (Extra developer fees)</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ None (Raw text API only)</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    ✓ Gemini 3.5 &amp; 3.8 Flash Included
                  </td>
                </tr>
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">PDF Catalog Knowledge Base (RAG)</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ Complex external vector DB</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ None</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    ✓ 1-Click PDF Upload &amp; Verified Q&amp;A
                  </td>
                </tr>
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">Voice Note Audio Intelligence</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ No voice processing</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ None</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    ✓ Listens &amp; Replies in Natural Voice
                  </td>
                </tr>
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">24-Hour Message Restriction</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ Strictly blocked outside 24h</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">Unprotected (High ban risk)</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    ✓ Flexible with Anti-Ban Jitter Delays
                  </td>
                </tr>
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">Cloud Server vs. Local PC</td>
                  <td className="p-4 sm:p-5 text-muted-foreground">Cloud Hosted</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ PC must stay ON 24/7</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    ✓ 24/7 Managed Cloud (99.9% Uptime)
                  </td>
                </tr>
                <tr>
                  <td className="p-4 sm:p-5 font-semibold text-foreground sticky left-0 bg-card/95 backdrop-blur-md z-10 shadow-[2px_0_5px_rgba(0,0,0,0.1)]">Setup &amp; Onboarding Time</td>
                  <td className="p-4 sm:p-5 text-rose-500 font-medium">✕ 3–7 Days Meta Approval</td>
                  <td className="p-4 sm:p-5 text-muted-foreground">15–30 Minutes</td>
                  <td className="p-4 sm:p-5 bg-emerald-500/10 text-emerald-500 font-bold border-l border-r border-emerald-500/30">
                    ✓ Instant 10-Second QR Scan
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ======================================================== */}
      {/* 7. FREQUENTLY ASKED QUESTIONS (FAQ)                     */}
      {/* ======================================================== */}
      <section id="faq" className="py-20 max-w-4xl mx-auto px-4 sm:px-6">
        <div className="text-center space-y-3 mb-12">
          <Badge className="bg-emerald-500/10 text-emerald-500 border-emerald-500/20 text-xs">
            Got Questions?
          </Badge>
          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground font-heading">
            Frequently Asked Questions
          </h2>
          <p className="text-xs text-muted-foreground">
            Everything you need to know about setup, pricing, AI models, and WhatsApp safety.
          </p>
        </div>

        <div className="space-y-3">
          {[
            {
              q: "Does this require the official WhatsApp Cloud API or Meta business approval?",
              a: "No! Our platform links directly to your existing WhatsApp business or personal phone number using high-speed WebSocket technology (Baileys engine), just like connecting WhatsApp Web. There are no approval delays or per-conversation message fees.",
            },
            {
              q: "Can the AI bot understand and reply in Bengali (বাংলা) or Hindi (हिंदी)?",
              a: "Yes! Powered by Google Gemini 3.5 & 3.8 Flash, the AI fluently reads, writes, and listens in Bengali, Hindi, English, and 100+ other regional dialects. It can even generate natural audio voice notes in native accents.",
            },
            {
              q: "How does the PDF Knowledge Base (Vector RAG) work?",
              a: "You simply upload your business brochures, admission circulars, or service price lists. Our semantic vector engine indexes the document. When a customer asks a question, the AI retrieves the exact paragraphs and formulates a verified answer.",
            },
            {
              q: "Will my WhatsApp number get banned for broadcasting?",
              a: "We have built-in anti-ban safeguards including randomized human jitter delays (3s-7s), personalized tags ({name}, {variable}), and batch intervals ensuring your broadcasts mimic authentic human typing behavior.",
            },
            {
              q: "How many WhatsApp accounts can I manage under one login?",
              a: "You can connect and manage up to 5 WhatsApp sessions simultaneously under one Pro subscription, complete with independent AI rules, knowledge bases, and live chat queues.",
            },
            {
              q: "What payment methods are supported for subscription?",
              a: "For India, we support UPI, Google Pay, PhonePe, Paytm, Net Banking, and Debit/Credit cards (₹299/mo). For Bangladesh and international users, we support PayPal, Credit Cards, and Crypto ($5 USD/mo).",
            },
          ].map((faq, idx) => (
            <Card
              key={idx}
              onClick={() => toggleFaq(idx)}
              className="border-border/60 hover:border-emerald-500/40 transition cursor-pointer overflow-hidden p-5 bg-card/60"
            >
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-xs sm:text-sm font-bold text-foreground flex items-center gap-2.5">
                  <HelpCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                  {faq.q}
                </h4>
                {openFaq === idx ? (
                  <ChevronUp className="w-4 h-4 text-muted-foreground shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                )}
              </div>
              {openFaq === idx && (
                <p className="text-xs text-muted-foreground mt-3 pl-6 leading-relaxed border-t border-border/40 pt-3">
                  {faq.a}
                </p>
              )}
            </Card>
          ))}
        </div>
      </section>

      {/* ======================================================== */}
      {/* 8. PRE-FOOTER CTA BANNER                                */}
      {/* ======================================================== */}
      <section className="py-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6">
          <div className="rounded-3xl p-8 sm:p-12 text-center bg-gradient-to-br from-emerald-500/15 via-teal-500/10 to-transparent border border-emerald-500/30 shadow-2xl relative overflow-hidden">
            <div className="max-w-2xl mx-auto space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#25D366] text-black flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/30">
                <Bot className="w-6 h-6" />
              </div>
              <h2 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-foreground font-heading">
                Ready to Automate Your WhatsApp?
              </h2>
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                Start your 7-day free trial right now. Full access to all AI, Vector RAG, and multi-session automation features. Flat ₹299 / month after trial.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <Button
                  asChild
                  size="lg"
                  className="w-full sm:w-auto min-h-[48px] px-8 text-sm font-bold bg-[#25D366] hover:bg-[#20ba5a] text-black shadow-lg shadow-emerald-500/30 active:scale-[0.98] transition-all gap-2"
                >
                  <Link to="/register">
                    <Sparkles className="w-4 h-4" />
                    Start 7-Day Free Trial
                  </Link>
                </Button>
                <Button
                  asChild
                  variant="outline"
                  size="lg"
                  className="w-full sm:w-auto min-h-[48px] px-6 text-sm font-semibold border-border hover:bg-muted/40 active:scale-[0.98] transition-all"
                >
                  <a
                    href="https://wa.me/918016181551?text=Hello%20I%20am%20interested%20in%20WA%20Platform"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Chat on WhatsApp Support
                  </a>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ======================================================== */}
      {/* 9. FOOTER                                               */}
      {/* ======================================================== */}
      <footer className="mt-auto border-t border-border/50 pt-10 pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))] bg-card/40 text-xs text-muted-foreground">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-500 flex items-center justify-center text-black font-extrabold text-sm shadow">
                WA
              </div>
              <div>
                <span className="font-bold text-foreground font-heading">WA Platform</span>
                <p className="text-[11px] text-muted-foreground">
                  Autonomous WhatsApp AI &amp; Multi-Session Automation
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs">
              <a href="#features" className="hover:text-foreground py-2 min-h-[44px] flex items-center">Features</a>
              <a href="#how-it-works" className="hover:text-foreground py-2 min-h-[44px] flex items-center">How It Works</a>
              <a href="#pricing" className="hover:text-foreground py-2 min-h-[44px] flex items-center">Pricing</a>
              <a href="#comparison" className="hover:text-foreground py-2 min-h-[44px] flex items-center">Compare</a>
              <Link to="/api-docs" className="hover:text-foreground py-2 min-h-[44px] flex items-center">API Docs</Link>
              <Link to="/changelog" className="hover:text-foreground py-2 min-h-[44px] flex items-center">Changelog</Link>
              <a href="/catalogue.pdf" target="_blank" rel="noopener noreferrer" className="hover:text-foreground text-emerald-500 font-semibold py-2 min-h-[44px] flex items-center">
                Catalogue PDF
              </a>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-[11px] font-mono text-emerald-500 font-semibold">
                All Systems Operational
              </span>
            </div>
          </div>

          <div className="pt-6 border-t border-border/40 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px]">
            <p>© 2026 WA Platform (wa.tvgo.buzz). All rights reserved.</p>
            <div className="flex items-center gap-4">
              <Link to="/login" className="hover:text-foreground py-1.5">Sign In</Link>
              <Link to="/register" className="hover:text-foreground py-1.5">Register</Link>
              <a
                href="https://wa.me/918016181551"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-emerald-500 text-foreground font-medium py-1.5"
              >
                Helpdesk: +91 918016181551
              </a>
            </div>
          </div>
        </div>
      </footer>

    </div>
  )
}

export default Landing