import { useState } from "react"
import {
  Sparkles,
  Key,
  QrCode,
  Keyboard,
  FileText,
  Megaphone,
  HelpCircle,
  Copy,
  Check,
  ArrowRight,
  ExternalLink,
  ShieldCheck,
  Search,
  BookOpen,
  ChevronDown,
  Cpu,
  Layers,
  Shuffle,
  Send,
  CheckCircle2,
  FileUp,
  Brain,
  Smartphone,
  Info,
  Clock,
  Image as ImageIcon,
  Users,
  Phone,
  Code2,
  PauseCircle,
} from "lucide-react"
import { Link } from "react-router-dom"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { isUserAdmin } from "@/lib/auth"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { toast } from "sonner"

export function Guide() {
  const isAdmin = isUserAdmin()
  const [searchQuery, setSearchQuery] = useState("")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [openFaq, setOpenFaq] = useState<number | null>(null)

  const copySnippet = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    setCopiedKey(label)
    toast.success(`Copied "${label}" to clipboard`)
    setTimeout(() => setCopiedKey(null), 2000)
  }

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id)
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" })
    }
  }

  const matchesSearch = (text: string) => {
    if (!searchQuery.trim()) return true
    return text.toLowerCase().includes(searchQuery.toLowerCase().trim())
  }

  const FAQS = [
    {
      q: "Is Google Gemini API Key completely free?",
      a: "Yes! Google AI Studio provides a generous free tier for Gemini models (including gemini-3.5-flash-lite and gemini-3.8-flash) with up to 15 Requests Per Minute (RPM) and 500 daily requests requiring no credit card or billing information.",
    },
    {
      q: "What should I do if my QR code expires or fails to load?",
      a: "WhatsApp QR codes rotate every 20 seconds for cryptographic security. Simply click 'Refresh QR' in the session modal. Or better yet, switch to the 8-Digit Pairing Code tab which never expires and requires no camera scan!",
    },
    {
      q: "Can I connect multiple WhatsApp phone numbers at the same time?",
      a: "Absolutely! The engine supports unlimited Multi-Session rotation. Connect 2, 5, or more numbers simultaneously. During mass broadcasts, the system intelligently round-robins across online sessions to distribute volume.",
    },
    {
      q: "What happens if my phone goes offline or runs out of battery?",
      a: "Because this platform runs on the official Baileys multi-device protocol, your server session stays online 24/7 even if your mobile temporarily turns off. WhatsApp only requires your master phone to check in online at least once every 14 days.",
    },
    {
      q: "How does the PDF Knowledge Base (RAG) work with Gemini?",
      a: "When you upload circulars, pricing sheets, or notices, our backend vectorizes them into 768-dimensional semantic embeddings. When a customer sends a message on WhatsApp, our vector search retrieves the most relevant chunks and instructs Gemini to answer using your exact business documents.",
    },
    {
      q: "How does Human Agent WhatsApp Handoff work? Does it pause the AI chat?",
      a: "In Sessions -> AI Persona, you can add one or multiple comma-separated Human Agent WhatsApp numbers. Whenever a customer asks for a human or shares key lead requirements, the main Gemini AI sends a complete structured briefing (name, phone, wa.me link, summary, recent transcript) to all configured agents — while keeping the customer's AI chat active with zero pause.",
    },
    {
      q: "What happens if a customer says 'Don't message me' or I link the same number twice?",
      a: "Our AI-Driven 10-Minute Smart Sleep Mode detects when a user asks to stop messaging, sends one polite apology, and pauses automated replies for 10 minutes without permanently blocking future inquiries. Also, our Duplicate Phone Guard automatically disconnects an older duplicate session if the same WhatsApp number is connected twice, preventing double replies.",
    },
  ]

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Hero Header Banner */}
      <div className="relative overflow-hidden rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/10 via-background to-blue-500/5 p-6 sm:p-8 shadow-lg">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-primary/20 text-primary border-primary/30 px-3 py-1 text-xs font-semibold rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5 mr-1.5 inline" /> Complete User Handbook & Onboarding
              </Badge>
              <Badge variant="outline" className="text-[11px] font-mono border-primary/30 text-primary">
                v2.0 React
              </Badge>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
              User Setup & Quickstart Guide
            </h1>
            <p className="text-sm text-muted-foreground leading-relaxed">
              Step-by-step instructions to generate your free Google Gemini AI Key, connect your WhatsApp number via QR code or 8-digit pairing code, upload business PDFs into vector memory, and launch intelligent automation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button asChild size="sm" className="shadow-sm font-semibold rounded-full gap-2">
              <Link to="/sessions">
                <Smartphone className="w-4 h-4" />
                Connect WhatsApp
              </Link>
            </Button>
            {isAdmin && (
              <Button asChild size="sm" variant="outline" className="rounded-full gap-2">
                <Link to="/settings">
                  <Brain className="w-4 h-4 text-primary" />
                  Configure AI Keys
                </Link>
              </Button>
            )}
          </div>
        </div>

        {/* Live Search Bar */}
        <div className="relative mt-6 max-w-xl">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search guide: 'pairing code', 'gemini api', 'qr scan', 'knowledge base', 'anti-ban'..."
            className="pl-10 h-11 bg-background/80 backdrop-blur rounded-full border-border/60 focus:border-primary text-sm shadow-sm"
          />
        </div>

        {/* Quick Nav Anchor Chips */}
        <div className="flex flex-wrap gap-2 mt-4 pt-4 border-t border-border/40">
          <button
            onClick={() => scrollToSection("section-gemini")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-amber-500/50 hover:text-amber-500 transition-colors flex items-center gap-1.5 font-medium"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500" /> 1. Gemini AI Key
          </button>
          <button
            onClick={() => scrollToSection("section-sessions")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-primary/50 hover:text-primary transition-colors flex items-center gap-1.5 font-medium"
          >
            <QrCode className="w-3.5 h-3.5 text-primary" /> 2. Connect WhatsApp
          </button>
          <button
            onClick={() => scrollToSection("section-pairing")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-sky-500/50 hover:text-sky-500 transition-colors flex items-center gap-1.5 font-medium"
          >
            <Keyboard className="w-3.5 h-3.5 text-sky-500" /> 3. 8-Digit Pairing Code
          </button>
          <button
            onClick={() => scrollToSection("section-kb")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-rose-500/50 hover:text-rose-500 transition-colors flex items-center gap-1.5 font-medium"
          >
            <FileText className="w-3.5 h-3.5 text-rose-500" /> 4. PDF Knowledge Base
          </button>
          <button
            onClick={() => scrollToSection("section-broadcast")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-primary/50 hover:text-primary transition-colors flex items-center gap-1.5 font-medium"
          >
            <Megaphone className="w-3.5 h-3.5 text-primary" /> 5. Broadcast & Anti-Ban
          </button>
          <button
            onClick={() => scrollToSection("section-handoff")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-emerald-500/50 hover:text-emerald-500 transition-colors flex items-center gap-1.5 font-medium"
          >
            <Phone className="w-3.5 h-3.5 text-emerald-500" /> 6. Human Agent & AI Guards
          </button>
          <button
            onClick={() => scrollToSection("section-api")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-sky-500/50 hover:text-sky-500 transition-colors flex items-center gap-1.5 font-medium"
          >
            <Code2 className="w-3.5 h-3.5 text-sky-500" /> 7. REST API & Changelog
          </button>
          <button
            onClick={() => scrollToSection("section-faq")}
            className="text-xs px-3 py-1.5 rounded-full border border-border/60 bg-background/50 hover:border-violet-500/50 hover:text-violet-500 transition-colors flex items-center gap-1.5 font-medium"
          >
            <HelpCircle className="w-3.5 h-3.5 text-violet-500" /> 8. FAQ
          </button>
        </div>
      </div>

      {/* 4-Step Interactive Visual Roadmap */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          {
            step: "1",
            title: "Generate Gemini Key",
            desc: "Get your 100% free API key from Google AI Studio in 60 seconds without credit card.",
            target: "section-gemini",
            color: "text-amber-500 border-amber-500/30 bg-amber-500/10",
          },
          {
            step: "2",
            title: "Save Key in Sessions",
            desc: "Go to Sessions -> Click AI Persona -> Paste key for automatic multi-session sync.",
            target: "section-gemini-save",
            color: "text-primary border-primary/30 bg-primary/10",
          },
          {
            step: "3",
            title: "Connect WhatsApp",
            desc: "Scan QR code or link with 8-digit phone pairing code instantly without camera.",
            target: "section-sessions",
            color: "text-sky-500 border-sky-500/30 bg-sky-500/10",
          },
          {
            step: "4",
            title: "Start Automation",
            desc: "Upload PDF circulars, launch scheduled broadcasts & handle customer inquiries 24/7.",
            target: "section-kb",
            color: "text-rose-500 border-rose-500/30 bg-rose-500/10",
          },
        ].map((item) => (
          <div
            key={item.step}
            onClick={() => scrollToSection(item.target)}
            className="cursor-pointer p-4 rounded-xl border border-border/60 bg-card hover:border-primary/50 hover:shadow-md transition-all group"
          >
            <div className={`w-7 h-7 rounded-full border flex items-center justify-center font-bold text-xs mb-2.5 ${item.color}`}>
              {item.step}
            </div>
            <h3 className="font-semibold text-sm text-foreground group-hover:text-primary transition-colors">
              {item.title}
            </h3>
            <p className="text-xs text-muted-foreground mt-1 leading-relaxed">{item.desc}</p>
          </div>
        ))}
      </div>

      {/* MODULE 1: Google Gemini AI Key Generation */}
      {matchesSearch("gemini google api key token aistudio free llm") && (
        <Card id="section-gemini" className="border-border/60 shadow-sm overflow-hidden scroll-mt-6">
          <CardHeader className="py-4 px-6 border-b border-border/40 bg-muted/20 flex flex-row items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-500 flex items-center justify-center shrink-0">
                <Key className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-foreground">
                  1. How to Generate Google Gemini AI Key (Free)
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Google provides 100% free Gemini API access with generous quota limits (<strong>15 RPM / 500 daily requests per Gemini API key</strong> on Flash-Lite — add multiple keys for higher combined limits).
                </p>
              </div>
            </div>
            <Button asChild size="sm" variant="outline" className="border-amber-500/40 text-amber-500 hover:bg-amber-500/10 gap-1.5 rounded-full">
              <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener noreferrer">
                <ExternalLink className="w-3.5 h-3.5" />
                Open Google AI Studio
              </a>
            </Button>
          </CardHeader>

          <CardContent className="p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Step 1 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <Badge className="bg-amber-500/20 text-amber-500 border-amber-500/30 font-bold text-[10px] px-2 py-0.5">
                    Step 1
                  </Badge>
                  <span className="text-xs font-semibold text-foreground">Sign In with your Google Account</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Visit <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer" className="text-amber-500 underline font-medium">aistudio.google.com/app/apikey</a> and log in with your Gmail or Workspace Google account.
                </p>
                <div className="p-2.5 rounded-lg bg-background/60 border border-border/40 text-[11px] text-muted-foreground flex items-center gap-2">
                  <Info className="w-4 h-4 text-sky-500 shrink-0" />
                  <span>You do <strong>NOT</strong> need any credit card or billing details. Free tier is activated instantly.</span>
                </div>
              </div>

              {/* Step 2 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <Badge className="bg-amber-500/20 text-amber-500 border-amber-500/30 font-bold text-[10px] px-2 py-0.5">
                    Step 2
                  </Badge>
                  <span className="text-xs font-semibold text-foreground">Click "Create API Key"</span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Click the blue <strong>"Create API Key"</strong> button. Select your default Google Cloud project or click <em>"Create key in new project"</em>.
                </p>
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-background border border-border/60 font-mono text-xs text-sky-400">
                  <span className="truncate">AIzaSyD9...X8kLm4Q</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs gap-1"
                    onClick={() => copySnippet("AIzaSyExampleFormatKey", "API Key Example")}
                  >
                    {copiedKey === "API Key Example" ? <Check className="w-3.5 h-3.5 text-primary" /> : <Copy className="w-3.5 h-3.5" />}
                  </Button>
                </div>
              </div>
            </div>

            {/* Step 3 & 4: Where to save */}
            <div id="section-gemini-save" className="p-5 rounded-xl border border-primary/30 bg-primary/5 space-y-3">
              <div className="flex items-center gap-2">
                <Badge className="bg-primary text-primary-foreground font-bold text-[10px] px-2.5 py-0.5 rounded-full">
                  Step 3 & 4
                </Badge>
                <h4 className="font-semibold text-sm text-foreground">
                  Where to Save your Gemini API Key in WhatsApp Platform
                </h4>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Once copied, go to{" "}
                <Link to="/sessions" className="text-primary font-semibold underline inline-flex items-center gap-1">
                  <Smartphone className="w-3 h-3" /> Sessions
                </Link>
                , find your connected WhatsApp number card, and tap the <strong className="text-primary">Bot Icon ("AI Persona")</strong>
                {isAdmin ? (
                  <>
                    . Or navigate directly to{" "}
                    <Link to="/settings" className="text-primary font-semibold underline inline-flex items-center gap-1">
                      Settings → Gemini AI
                    </Link>
                  </>
                ) : null}
                .
              </p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Inside the modal, paste your key into the <strong>"Custom Gemini AI API Key(s)"</strong> box and tap <strong>"Save AI Settings"</strong>.
                <span className="text-amber-500 font-medium ml-1">Auto-Inherit:</span> You only need to set this on <em>any one session</em> — your key is automatically shared and auto-inherited across all your sessions!
              </p>
              <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
                <Badge variant="outline" className="border-border/60 bg-background/50 font-mono gap-1.5 py-1">
                  <Cpu className="w-3 h-3 text-amber-500" /> Default: gemini-3.5-flash-lite / gemini-3.8-flash
                </Badge>
                <Badge variant="outline" className="border-border/60 bg-background/50 font-mono gap-1.5 py-1">
                  <Shuffle className="w-3 h-3 text-primary" /> Multi-Key Round-Robin Supported
                </Badge>
                <Badge variant="outline" className="border-border/60 bg-background/50 font-mono gap-1.5 py-1">
                  <Layers className="w-3 h-3 text-sky-500" /> Auto-Inherited Across All Sessions
                </Badge>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* MODULE 2: WhatsApp Session Creation (Dual Methods) */}
      {matchesSearch("session qr code camera pairing phone connect whatsapp link device") && (
        <Card id="section-sessions" className="border-border/60 shadow-sm overflow-hidden scroll-mt-6">
          <CardHeader className="py-4 px-6 border-b border-border/40 bg-muted/20 flex flex-row items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/30 text-primary flex items-center justify-center shrink-0">
                <QrCode className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-foreground">
                  2. How to Connect WhatsApp Session (Dual Methods)
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  You can link your WhatsApp number using either Camera QR Scan or 8-Digit Phone Pairing Code.
                </p>
              </div>
            </div>
            <Button asChild size="sm" className="font-semibold rounded-full gap-2 shadow-sm">
              <Link to="/sessions">
                <Smartphone className="w-4 h-4" />
                Go to Sessions Page
              </Link>
            </Button>
          </CardHeader>

          <CardContent className="p-6 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Method A: QR Code Scan */}
              <div className="p-5 rounded-xl border border-primary/25 bg-primary/[0.03] space-y-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <Badge className="bg-primary/20 text-primary border-primary/30 font-bold text-xs px-2.5 py-0.5">
                      <QrCode className="w-3.5 h-3.5 mr-1.5 inline" /> Method A: QR Code Scan
                    </Badge>
                    <span className="text-[11px] text-muted-foreground font-medium">Recommended for Desktop</span>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-primary/20 text-primary border border-primary/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">1</span>
                      <span className="text-muted-foreground">Go to <Link to="/sessions" className="text-primary font-semibold underline">Sessions</Link> and tap <strong>"Add Session"</strong>.</span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-primary/20 text-primary border border-primary/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">2</span>
                      <span className="text-muted-foreground">Enter a friendly name (e.g. <code>Office WA</code>) and choose <strong>QR Code</strong> mode.</span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-primary/20 text-primary border border-primary/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">3</span>
                      <div className="text-muted-foreground">
                        Open <strong>WhatsApp on your Phone</strong>:
                        <ul className="mt-1 list-disc list-inside space-y-1 text-foreground/80">
                          <li><strong>Android:</strong> Tap 3 dots (top right) → <em>Linked devices</em> → <em>Link a device</em>.</li>
                          <li><strong>iPhone:</strong> Go to <em>Settings</em> (bottom right) → <em>Linked Devices</em> → <em>Link a Device</em>.</li>
                        </ul>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-primary/20 text-primary border border-primary/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">4</span>
                      <span className="text-muted-foreground">Point your phone camera at the QR code. The session turns <strong className="text-primary">ONLINE</strong> in 3 seconds!</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Method B: 8-Digit Pairing Code */}
              <div id="section-pairing" className="p-5 rounded-xl border border-sky-500/25 bg-sky-500/[0.03] space-y-4 flex flex-col justify-between scroll-mt-6">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <Badge className="bg-sky-500/20 text-sky-500 border-sky-500/30 font-bold text-xs px-2.5 py-0.5">
                      <Keyboard className="w-3.5 h-3.5 mr-1.5 inline" /> Method B: 8-Digit Pairing Code
                    </Badge>
                    <Badge variant="outline" className="text-[10px] text-primary border-primary/40 bg-primary/10 font-bold">
                      No Camera Needed!
                    </Badge>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-sky-500/20 text-sky-500 border border-sky-500/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">1</span>
                      <span className="text-muted-foreground">On the <Link to="/sessions" className="text-sky-500 font-semibold underline">Sessions</Link> page, tap <strong>"Add Session"</strong> & select <strong>"Pairing Code"</strong> tab.</span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-sky-500/20 text-sky-500 border border-sky-500/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">2</span>
                      <span className="text-muted-foreground">Enter your international phone number (e.g. <code>919876543210</code>) and tap <strong>"Request Pairing Code"</strong>.</span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-sky-500/20 text-sky-500 border border-sky-500/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">3</span>
                      <div className="text-muted-foreground">
                        An 8-character code appears on screen:
                        <div className="inline-block mt-1 font-mono font-bold text-sm tracking-wider px-3 py-1 rounded bg-background border border-sky-500/40 text-sky-400">
                          ABCD-1234
                        </div>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-full bg-sky-500/20 text-sky-500 border border-sky-500/30 flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5">4</span>
                      <span className="text-muted-foreground">Open WhatsApp → <em>Linked Devices</em> → <em>Link a Device</em> → tap <strong>"Link with phone number instead"</strong> → enter code. Done!</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="p-3 rounded-xl border border-primary/30 bg-primary/5 flex items-center gap-3 text-xs text-muted-foreground">
              <ShieldCheck className="w-5 h-5 text-primary shrink-0" />
              <span><strong className="text-foreground">Pro Tip:</strong> Disable <em>"Aggressive Battery Saver"</em> for WhatsApp on your Android phone so the connection never sleeps.</span>
            </div>
          </CardContent>
        </Card>
      )}

      {/* MODULE 3: PDF Knowledge Base (RAG) & Auto-Replies */}
      {matchesSearch("pdf knowledge base rag documents vector auto reply circulars nsou pib") && (
        <Card id="section-kb" className="border-border/60 shadow-sm overflow-hidden scroll-mt-6">
          <CardHeader className="py-4 px-6 border-b border-border/40 bg-muted/20 flex flex-row items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-foreground">
                  3. How to Setup PDF Knowledge Base (RAG)
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Train Gemini AI on your university notices, product catalogs, price lists, or office exam circulars.
                </p>
              </div>
            </div>
            <Button asChild size="sm" variant="outline" className="border-rose-500/40 text-rose-500 hover:bg-rose-500/10 gap-1.5 rounded-full">
              <Link to="/knowledge-base">
                <FileUp className="w-3.5 h-3.5" />
                Open Knowledge Base
              </Link>
            </Button>
          </CardHeader>

          <CardContent className="p-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-rose-500/10 text-rose-500 flex items-center justify-center font-bold text-xs">
                    1
                  </div>
                  <h4 className="font-semibold text-xs text-foreground">Upload Document</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Drop any PDF brochure or circular. Google Gemini Document AI extracts tables, dates, and text in Bengali & English with 100% precision.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-sky-500/10 text-sky-500 flex items-center justify-center font-bold text-xs">
                    2
                  </div>
                  <h4 className="font-semibold text-xs text-foreground">Semantic Vector Indexing</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  The system splits documents into semantic chunks and creates 768-dimensional embeddings for instantaneous sub-second similarity matching.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold text-xs">
                    3
                  </div>
                  <h4 className="font-semibold text-xs text-foreground">Smart Auto-Reply</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  When a customer asks a question on WhatsApp, Gemini analyzes the extracted chunks and returns an authoritative, polite answer in seconds!
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* MODULE 4: Complete Bulk Broadcast & Anti-Ban Guide */}
      {matchesSearch("broadcast spintax anti-ban bulk campaign jitter numbers csv excel image pool delay rotation pause resume") && (
        <Card id="section-broadcast" className="border-border/60 shadow-sm overflow-hidden scroll-mt-6">
          <CardHeader className="py-4 px-6 border-b border-border/40 bg-muted/20 flex flex-row items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-primary/10 border border-primary/30 text-primary flex items-center justify-center shrink-0">
                <Megaphone className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-foreground">
                  4. Complete Bulk Broadcast & Anti-Ban User Guide
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Step-by-step walkthrough to launch safe, personalized WhatsApp campaigns with Spintax, Random Image Pool & Anti-Ban Delay.
                </p>
              </div>
            </div>
            <Button asChild size="sm" variant="outline" className="border-primary/40 text-primary hover:bg-primary/10 gap-1.5 rounded-full">
              <Link to="/broadcast">
                <Send className="w-3.5 h-3.5" />
                Open Broadcaster
              </Link>
            </Button>
          </CardHeader>

          <CardContent className="p-6 space-y-6">
            {/* Visual Workflow & Anti-Ban Infographics */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border/60 bg-muted/10 overflow-hidden">
                <img
                  src={`${import.meta.env.BASE_URL}guide/broadcast-workflow.jpg`}
                  alt="WhatsApp Bulk Broadcast 5-Step Workflow"
                  className="w-full h-auto object-cover"
                />
                <div className="px-3.5 py-2 border-t border-border/40 text-[11px] text-muted-foreground flex items-center justify-between">
                  <span className="font-semibold text-foreground">5-Step Broadcast Workflow</span>
                  <span>Sessions → Recipients → Spintax → Delay → Delivery</span>
                </div>
              </div>
              <div className="rounded-xl border border-border/60 bg-muted/10 overflow-hidden">
                <img
                  src={`${import.meta.env.BASE_URL}guide/anti-ban-engine.jpg`}
                  alt="Anti-Ban Protection Engine Architecture"
                  className="w-full h-auto object-cover"
                />
                <div className="px-3.5 py-2 border-t border-border/40 text-[11px] text-muted-foreground flex items-center justify-between">
                  <span className="font-semibold text-foreground">4-Layer Anti-Ban Protection</span>
                  <span>Rotation + Spintax + Media Pool + Sequential Delay</span>
                </div>
              </div>
            </div>

            {/* 6-Step Detailed Walkthrough */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {/* Step 1 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px] border-primary/40 text-primary font-mono">STEP 1</Badge>
                  <Smartphone className="w-4 h-4 text-primary" />
                </div>
                <h4 className="font-semibold text-xs text-foreground">Select Connected Session(s)</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  First connect 1 or more WhatsApp numbers in <Link to="/sessions" className="text-primary underline">Sessions</Link>. Offline sessions are automatically disabled and skipped. Select 2+ online numbers for <strong>Multi-Session Rotation</strong> to distribute volume safely.
                </p>
              </div>

              {/* Step 2 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px] border-primary/40 text-primary font-mono">STEP 2</Badge>
                  <Users className="w-4 h-4 text-sky-400" />
                </div>
                <h4 className="font-semibold text-xs text-foreground">Add Recipients (3 Modes)</h4>
                <ul className="text-xs text-muted-foreground space-y-1 list-disc pl-4 leading-relaxed">
                  <li><strong>CSV / Excel Upload:</strong> Upload <code>.csv</code> or <code>.xlsx</code> with country-code numbers (e.g. <code>919876543210</code>).</li>
                  <li><strong>Manual Paste:</strong> Paste numbers separated by comma or new line.</li>
                  <li><strong>Saved Contacts:</strong> Pick directly from your synced WhatsApp contacts.</li>
                </ul>
              </div>

              {/* Step 3 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px] border-primary/40 text-primary font-mono">STEP 3</Badge>
                  <Shuffle className="w-4 h-4 text-amber-500" />
                </div>
                <h4 className="font-semibold text-xs text-foreground">Write Template with Spintax & Variables</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Use <code>&#123;&#123;name&#125;&#125;</code> / <code>&#123;&#123;city&#125;&#125;</code> from your CSV and <code>&#123;Hi|Hello|Hey&#125;</code> Spintax so every contact gets a unique message. Click <strong>Test Spintax</strong> to preview 3 live WhatsApp bubbles before sending.
                </p>
              </div>

              {/* Step 4 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px] border-primary/40 text-primary font-mono">STEP 4</Badge>
                  <ImageIcon className="w-4 h-4 text-purple-400" />
                </div>
                <h4 className="font-semibold text-xs text-foreground">Random Image Pool (Optional)</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Upload <strong>1 to 10 images</strong> into the Random Image Pool. For each recipient, the engine picks <strong>1 random image</strong> from your pool and attaches your Spintax message as the caption.
                </p>
              </div>

              {/* Step 5 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px] border-primary/40 text-primary font-mono">STEP 5</Badge>
                  <Clock className="w-4 h-4 text-emerald-400" />
                </div>
                <h4 className="font-semibold text-xs text-foreground">Set Random Anti-Ban Delay & Pre-Check</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Messages are sent sequentially with a random pause (recommended <strong>8s – 18s</strong> or <strong>15s – 30s</strong>; delays under 5s trigger an Anti-Ban warning) plus optional <strong>Batch Cooldown</strong>. Keep <strong>Verify WhatsApp Registration</strong> ON to skip invalid numbers automatically.
                </p>
              </div>

              {/* Step 6 */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2.5">
                <div className="flex items-center justify-between">
                  <Badge variant="outline" className="text-[10px] border-primary/40 text-primary font-mono">STEP 6</Badge>
                  <ShieldCheck className="w-4 h-4 text-emerald-500" />
                </div>
                <h4 className="font-semibold text-xs text-foreground">Launch, Pause & Monitor Live</h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Click <strong>Launch Broadcast Campaign</strong>. Track real-time <strong>Sent / Failed / Pending</strong> progress in Campaign History, and use <strong>Pause / Resume</strong> anytime if you need to stop or continue later.
                </p>
              </div>
            </div>

            {/* Spintax + CSV Examples */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Spintax Section */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-3">
                <div className="flex items-center gap-2">
                  <Shuffle className="w-4 h-4 text-amber-500" />
                  <h4 className="font-semibold text-xs text-foreground">Copy-Ready Spintax Template</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Spintax randomly permutes words so WhatsApp spam filters never detect identical repetitive message hashes.
                </p>
                <div className="p-2.5 rounded-lg bg-background border border-border/60 font-mono text-xs text-sky-400 flex items-center justify-between gap-2">
                  <span className="truncate">&#123;Hello|Hi|Hey&#125; &#123;&#123;name&#125;&#125;, &#123;our latest offer|special discount&#125; is waiting!</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs shrink-0"
                    onClick={() => copySnippet("{Hello|Hi|Hey} {{name}}, {our latest offer|special discount} is waiting for you!", "Spintax Example")}
                  >
                    {copiedKey === "Spintax Example" ? <Check className="w-3.5 h-3.5 text-primary" /> : <Copy className="w-3.5 h-3.5" />}
                  </Button>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-primary font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Tip: For cold/new WhatsApp numbers, use 15–30s or 25–45s delay and keep daily volume gradual.</span>
                </div>
              </div>

              {/* CSV/Excel Format */}
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-3">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-primary" />
                  <h4 className="font-semibold text-xs text-foreground">CSV / Excel File Format</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Column 1 must contain phone numbers with country code (e.g. <code>919876543210</code> or <code>88017...</code>). Other columns work as <code>&#123;&#123;name&#125;&#125;</code>, <code>&#123;&#123;city&#125;&#125;</code>, etc.
                </p>
                <div className="p-2.5 rounded-lg bg-background border border-border/60 font-mono text-xs space-y-1">
                  <div className="text-sky-400 font-bold">phone,name,city</div>
                  <div className="text-muted-foreground">919876543210,Rahul,Kolkata</div>
                  <div className="text-muted-foreground">919876543211,Priya,Mumbai</div>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* MODULE 5: Human Agent Handoff & AI Smart Guards */}
      {matchesSearch("human agent handoff notification multiple numbers sleep mode duplicate guard double reply") && (
        <Card id="section-handoff" className="border-border/60 shadow-sm overflow-hidden scroll-mt-6">
          <CardHeader className="py-4 px-6 border-b border-border/40 bg-muted/20 flex flex-row items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 flex items-center justify-center shrink-0">
                <Phone className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-foreground">
                  5. Human Agent Handoff & AI Smart Guards
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Multi-agent WhatsApp lead alerts without pausing chats, 10-minute AI Sleep Mode, and Duplicate Number protection.
                </p>
              </div>
            </div>
            <Button asChild size="sm" variant="outline" className="border-emerald-500/40 text-emerald-500 hover:bg-emerald-500/10 gap-1.5 rounded-full">
              <Link to="/sessions">
                <Smartphone className="w-3.5 h-3.5" />
                Configure in Sessions
              </Link>
            </Button>
          </CardHeader>

          <CardContent className="p-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-emerald-500" />
                  <h4 className="font-semibold text-xs text-foreground">Multi-Agent Lead Briefing</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  In <strong>Sessions → AI Persona</strong>, enter one or multiple comma-separated WhatsApp numbers (e.g. <code>919876543210, 919876543211</code>). When a customer asks for a human or shares lead details, the AI notifies all agents with a full summary + <code>wa.me</code> link — without pausing the chat.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <PauseCircle className="w-4 h-4 text-amber-500" />
                  <h4 className="font-semibold text-xs text-foreground">AI 10-Minute Smart Sleep Mode</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  If a customer says <em>"don't msg me"</em> or <em>"not interested"</em>, the main Gemini chat model politely apologizes once and pauses automated replies for <strong>10 minutes</strong> — preventing repetitive loops while keeping future inquiries active.
                </p>
              </div>

              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-sky-500" />
                  <h4 className="font-semibold text-xs text-foreground">Duplicate Number Guard</h4>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  If the same WhatsApp number is accidentally linked to two sessions, the system automatically disconnects the older duplicate session on connection open so customers never receive double AI replies.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* MODULE 6: Developer REST API & Public Changelog */}
      {matchesSearch("rest api key x-api-key endpoints webhook changelog updates") && (
        <Card id="section-api" className="border-border/60 shadow-sm overflow-hidden scroll-mt-6">
          <CardHeader className="py-4 px-6 border-b border-border/40 bg-muted/20 flex flex-row items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-500 flex items-center justify-center shrink-0">
                <Code2 className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-foreground">
                  6. Developer REST API & Live Changelog
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Integrate WhatsApp messaging, number verification, and broadcasts into your website, CRM, or ERP.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline" className="border-sky-500/40 text-sky-500 hover:bg-sky-500/10 gap-1.5 rounded-full">
                <Link to="/api-docs">
                  <Code2 className="w-3.5 h-3.5" />
                  Open API Docs
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline" className="rounded-full gap-1.5">
                <a href="/changelog" target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="w-3.5 h-3.5" />
                  View Changelog
                </a>
              </Button>
            </div>
          </CardHeader>

          <CardContent className="p-6 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-muted-foreground">
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-1.5">
                <div className="font-semibold text-foreground">1. Generate Your Personal API Key</div>
                <p className="leading-relaxed">
                  Go to <Link to="/apikeys" className="text-sky-500 font-semibold underline">API Keys</Link> to create your 15-character <code>x-api-key</code>. Your key only accesses your own WhatsApp sessions. Never share your Admin master key.
                </p>
              </div>
              <div className="p-4 rounded-xl border border-border/60 bg-muted/10 space-y-1.5">
                <div className="font-semibold text-foreground">2. Test Live Endpoints in API Docs</div>
                <p className="leading-relaxed">
                  Use <Link to="/api-docs" className="text-sky-500 font-semibold underline">API Docs</Link> to test <code>POST /api/messages/send</code>, <code>POST /api/contacts/check-number</code>, <code>POST /api/broadcast/send</code>, and <code>POST /api/knowledge-base/query</code> with copy-ready cURL, Node.js, Python &amp; PHP snippets.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* MODULE 7: Frequently Asked Questions & Troubleshooting */}
      {matchesSearch("faq questions troubleshooting errors battery quota logout rate limit") && (
        <Card id="section-faq" className="border-border/60 shadow-sm overflow-hidden scroll-mt-6">
          <CardHeader className="py-4 px-6 border-b border-border/40 bg-muted/20">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-violet-500/10 border border-violet-500/30 text-violet-500 flex items-center justify-center shrink-0">
                <HelpCircle className="w-5 h-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-foreground">
                  7. Frequently Asked Questions (FAQ)
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Quick answers to common questions and troubleshooting diagnostics.
                </p>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-6 space-y-2.5">
            {FAQS.map((faq, idx) => {
              const isOpen = openFaq === idx
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-border/60 bg-muted/10 overflow-hidden transition-all"
                >
                  <button
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full py-3 px-4 flex items-center justify-between text-left font-semibold text-xs sm:text-sm text-foreground hover:text-primary transition-colors gap-3"
                  >
                    <span>{faq.q}</span>
                    <ChevronDown className={`w-4 h-4 shrink-0 transition-transform ${isOpen ? "rotate-180 text-primary" : "text-muted-foreground"}`} />
                  </button>
                  {isOpen && (
                    <div className="px-4 pb-3.5 pt-1 text-xs text-muted-foreground leading-relaxed border-t border-border/40 bg-background/50">
                      {faq.a}
                    </div>
                  )}
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}
    </div>
  )
}
