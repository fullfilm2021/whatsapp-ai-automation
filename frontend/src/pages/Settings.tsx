import { useState, useEffect } from "react"
import { Navigate } from "react-router-dom"
import { isUserAdmin } from "@/lib/auth"
import {
  Settings as SettingsIcon,
  Key,
  Bot,
  MapPin,
  Globe,
  Mic,
  Save,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Clock,
  RefreshCw,
  Trash2,
  Activity,
  Check,
  Radio,
  Sliders,
  AlertTriangle,
  XCircle,
  ShieldCheck,
  ShieldAlert,
  Image as ImageIcon
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { modalConfirm, modalAlert } from "@/components/ui/modal-alert"
import { toast } from "sonner"

interface KeyMetric {
  id?: number | string
  api_key_masked?: string
  total_calls?: number
  success_count?: number
  fail_count?: number
  last_model_used?: string
  last_used_at?: string
  last_error?: string
  // Compatibility fallbacks
  maskedKey?: string
  total?: number
  success?: number
  failed?: number
  successRate?: number
  lastModel?: string
  lastUsed?: string
  health?: string
}

export function Settings() {
  if (!isUserAdmin()) {
    return <Navigate to="/dashboard" replace />
  }

  const [geminiApiKey, setGeminiApiKey] = useState("")
  const [geminiModel, setGeminiModel] = useState("gemini-3.5-flash-lite, gemini-3.8-flash, gemini-3.6-flash, gemini-3.7-flash, gemini-3.1-flash-lite, gemini-flash-lite-latest")
  const [mapsGrounding, setMapsGrounding] = useState(true)
  const [searchGrounding, setSearchGrounding] = useState(false)
  const [pibScraping, setPibScraping] = useState(false)
  const [ttsEngine, setTtsEngine] = useState("gemini")
  const [edgeTtsVoice, setEdgeTtsVoice] = useState("bn-IN-TanishaaNeural")
  const [timezone, setTimezone] = useState("Asia/Kolkata")
  const [mediaRetention, setMediaRetention] = useState(30)
  const [savedMessage, setSavedMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Test Gemini state
  const [testingGemini, setTestingGemini] = useState(false)
  const [testGeminiResult, setTestGeminiResult] = useState<{ success: boolean; message: string } | null>(null)

  // Cloudflare Workers AI state
  const [cfAccountId, setCfAccountId] = useState("")
  const [cfApiToken, setCfApiToken] = useState("")
  const [cfImageModel, setCfImageModel] = useState("@cf/black-forest-labs/flux-1-schnell")
  const [testingCf, setTestingCf] = useState(false)
  const [testCfResult, setTestCfResult] = useState<{ success: boolean; message: string } | null>(null)

  // Key Metrics
  const [keyMetrics, setKeyMetrics] = useState<KeyMetric[]>([])
  const [loadingMetrics, setLoadingMetrics] = useState(false)

  const loadSettings = async () => {
    try {
      const res = await api.get("/settings")
      const d = res.data?.data || res.data || {}
      const isTruthy = (val: any) => val === true || val === "true" || val === 1 || val === "1"

      if (d.gemini_api_key) setGeminiApiKey(d.gemini_api_key)
      if (d.gemini_model) setGeminiModel(d.gemini_model)
      if (d.gemini_maps_grounding !== undefined) {
        setMapsGrounding(isTruthy(d.gemini_maps_grounding))
      } else {
        setMapsGrounding(true)
      }
      if (d.gemini_search_grounding !== undefined) {
        setSearchGrounding(isTruthy(d.gemini_search_grounding))
      } else {
        setSearchGrounding(false)
      }
      if (d.pib_scraping_enabled !== undefined) {
        setPibScraping(isTruthy(d.pib_scraping_enabled))
      } else {
        setPibScraping(false)
      }
      if (d.tts_engine) setTtsEngine(d.tts_engine)
      if (d.edge_tts_voice) setEdgeTtsVoice(d.edge_tts_voice)
      if (d.timezone) setTimezone(d.timezone)
      if (d.media_retention_days) setMediaRetention(Number(d.media_retention_days))
      if (d.cloudflare_account_id) setCfAccountId(d.cloudflare_account_id)
      if (d.cloudflare_api_token) setCfApiToken(d.cloudflare_api_token)
      if (d.cloudflare_image_model) setCfImageModel(d.cloudflare_image_model)
    } catch (e) {
      console.warn(e)
    }
  }

  const loadKeyMetrics = async () => {
    setLoadingMetrics(true)
    try {
      const res = await api.get("/settings/key-metrics")
      const list = res.data?.data || res.data?.metrics || (Array.isArray(res.data) ? res.data : [])
      setKeyMetrics(Array.isArray(list) ? list : [])
    } catch (e) {
      setKeyMetrics([])
    } finally {
      setLoadingMetrics(false)
    }
  }

  useEffect(() => {
    loadSettings()
    loadKeyMetrics()
  }, [])

  // Save Settings
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setSavedMessage(null)

    try {
      await api.post("/settings", {
        gemini_api_key: geminiApiKey,
        gemini_model: geminiModel,
        gemini_maps_grounding: mapsGrounding ? "1" : "0",
        gemini_search_grounding: searchGrounding ? "1" : "0",
        pib_scraping_enabled: pibScraping ? "1" : "0",
        tts_engine: ttsEngine,
        edge_tts_voice: edgeTtsVoice,
        timezone,
        media_retention_days: mediaRetention,
        cloudflare_account_id: cfAccountId,
        cloudflare_api_token: cfApiToken,
        cloudflare_image_model: cfImageModel,
      })
      setSavedMessage("Platform AI & System settings saved successfully!")
      setTimeout(() => setSavedMessage(null), 4000)
    } catch (err: any) {
      modalAlert({
        title: "Save Failed",
        message: err.message || "Failed to save settings",
        type: "danger",
      })
    } finally {
      setSaving(false)
    }
  }

  // Test Gemini
  const handleTestGemini = async () => {
    setTestingGemini(true)
    setTestGeminiResult(null)
    try {
      const res = await api.post("/settings/test-gemini", {
        apiKey: geminiApiKey.split(/[\n,]+/)[0]?.trim(),
      })
      setTestGeminiResult({
        success: true,
        message: res.message || "Gemini connection successful! API key is verified and active.",
      })
    } catch (err: any) {
      setTestGeminiResult({
        success: false,
        message: err.message || "Gemini connection test failed.",
      })
    } finally {
      setTestingGemini(false)
    }
  }

  // Test Cloudflare Workers AI
  const handleTestCloudflare = async () => {
    setTestingCf(true)
    setTestCfResult(null)
    try {
      const res = await api.post("/settings/test-cloudflare", {
        accountId: cfAccountId,
        apiToken: cfApiToken,
        model: cfImageModel,
      })
      setTestCfResult({
        success: true,
        message: res.message || "Cloudflare Workers AI connected successfully!",
      })
    } catch (err: any) {
      setTestCfResult({
        success: false,
        message: err.message || "Cloudflare Workers AI test failed.",
      })
    } finally {
      setTestingCf(false)
    }
  }

  // Reset Metrics
  const handleResetMetrics = async () => {
    const confirmed = await modalConfirm({
      title: "Reset Key Usage Metrics",
      message: "Are you sure you want to reset key usage metrics?",
      type: "warning",
      confirmText: "Reset Metrics",
    })
    if (!confirmed) return

    try {
      await api.post("/settings/key-metrics/reset")
      toast.success("Gemini API key usage & health metrics reset successfully!")
      loadKeyMetrics()
    } catch (e: any) {
      modalAlert({
        title: "Reset Failed",
        message: e.message || "Failed to reset metrics",
        type: "danger",
      })
    }
  }

  const quickModels = [
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.7-flash",
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
  ]

  const appendModel = (m: string) => {
    if (!geminiModel.includes(m)) {
      setGeminiModel((prev) => (prev ? `${prev}, ${m}` : m))
    }
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Banner Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 shadow-sm">
            <SettingsIcon className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
              Platform & AI Engine Settings
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Configure Google Gemini round-robin keys, models, Google Search/Maps grounding & Neural TTS voice.
            </p>
          </div>
        </div>
      </div>

      {savedMessage && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2 font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedMessage}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: AI & Grounding Configuration (8 cols) */}
          <div className="lg:col-span-8 space-y-6">
            {/* Gemini API Keys & Models */}
            <Card className="border-border/60 shadow-md">
              <CardHeader className="p-4 sm:p-5 border-b border-border/40 pb-4">
                <CardTitle className="text-sm font-bold flex items-center gap-2 text-foreground">
                  <Bot className="w-4 h-4 text-emerald-500" />
                  Google Gemini AI Engine (Round-Robin Multi-Key)
                </CardTitle>
              </CardHeader>

              <CardContent className="p-4 sm:p-6 space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span>Google Gemini AI API Keys</span>
                    <span className="text-[11px] text-muted-foreground">One key per line for round-robin rotation</span>
                  </label>
                  <textarea
                    rows={4}
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    placeholder="AIzaSy...&#10;AIzaSy..."
                    className="w-full text-xs font-mono rounded-xl border border-border/60 bg-background/50 p-3 text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-semibold text-foreground flex items-center justify-between">
                    <span>Gemini Models Fallback List</span>
                    <span className="text-[11px] text-muted-foreground">Comma-separated for auto-failover</span>
                  </label>
                  <Input
                    value={geminiModel}
                    onChange={(e) => setGeminiModel(e.target.value)}
                    className="h-10 text-xs font-mono"
                  />

                  {/* Quick Add Model Pills */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground mr-1">Quick Add:</span>
                    {quickModels.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => appendModel(m)}
                        className="text-[11px] px-2 py-0.5 rounded-md bg-muted/60 hover:bg-emerald-500/10 hover:text-emerald-400 border border-border/50 transition-colors font-mono cursor-pointer"
                      >
                        + {m}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Grounding & Scraping Toggles */}
                <div className="space-y-3 pt-2">
                  {/* Google Maps Grounding */}
                  <div
                    onClick={() => setMapsGrounding(!mapsGrounding)}
                    className="p-3.5 rounded-xl bg-muted/40 border border-border/40 hover:border-emerald-500/30 hover:bg-muted/60 flex items-center justify-between gap-3 cursor-pointer select-none transition-all"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <MapPin className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Google Maps Grounding (Nearby Places & Directions)</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Enables Gemini to lookup live addresses, shops, ATMs, routes and nearby businesses via Google Maps API. (Recommended)
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[11px] font-mono font-bold ${mapsGrounding ? "text-emerald-400" : "text-muted-foreground"}`}>
                        {mapsGrounding ? "ON" : "OFF"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={mapsGrounding}
                        onClick={(e) => {
                          e.stopPropagation()
                          setMapsGrounding(!mapsGrounding)
                        }}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          mapsGrounding ? "bg-emerald-500" : "bg-muted-foreground/30"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                            mapsGrounding ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* Google Search Grounding */}
                  <div
                    onClick={() => setSearchGrounding(!searchGrounding)}
                    className="p-3.5 rounded-xl bg-muted/40 border border-border/40 hover:border-sky-500/30 hover:bg-muted/60 flex items-center justify-between gap-3 cursor-pointer select-none transition-all"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Globe className="w-3.5 h-3.5 text-sky-400" />
                        <span>Google Search Grounding (Live Web Search)</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Grounds responses in live Google Web Search for breaking news, cricket scores & current facts. (Default: OFF)
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[11px] font-mono font-bold ${searchGrounding ? "text-sky-400" : "text-muted-foreground"}`}>
                        {searchGrounding ? "ON" : "OFF"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={searchGrounding}
                        onClick={(e) => {
                          e.stopPropagation()
                          setSearchGrounding(!searchGrounding)
                        }}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          searchGrounding ? "bg-sky-500" : "bg-muted-foreground/30"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                            searchGrounding ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>

                  {/* PIB Auto-Scraping */}
                  <div
                    onClick={() => setPibScraping(!pibScraping)}
                    className="p-3.5 rounded-xl bg-muted/40 border border-border/40 hover:border-amber-500/30 hover:bg-muted/60 flex items-center justify-between gap-3 cursor-pointer select-none transition-all"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <Radio className="w-3.5 h-3.5 text-amber-400" />
                        <span>PIB Auto-Scraping & Sync (Press Information Bureau)</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Automatically scrapes official Govt Press Information Bureau press releases every 30 mins into Knowledge Base. (Default: OFF)
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-[11px] font-mono font-bold ${pibScraping ? "text-amber-400" : "text-muted-foreground"}`}>
                        {pibScraping ? "ON" : "OFF"}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={pibScraping}
                        onClick={(e) => {
                          e.stopPropagation()
                          setPibScraping(!pibScraping)
                        }}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          pibScraping ? "bg-amber-500" : "bg-muted-foreground/30"
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-md transition duration-200 ease-in-out ${
                            pibScraping ? "translate-x-4" : "translate-x-0"
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Test Connection Button & Result */}
                <div className="pt-2 flex flex-col sm:flex-row items-start sm:items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleTestGemini}
                    disabled={testingGemini || !geminiApiKey.trim()}
                    className="h-9 text-xs gap-1.5 text-sky-400 border-sky-400/30 hover:bg-sky-500/10 cursor-pointer"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${testingGemini ? "animate-spin" : ""}`} />
                    <span>{testingGemini ? "Testing Socket..." : "Test Gemini AI Connection"}</span>
                  </Button>

                  {testGeminiResult && (
                    <div
                      className={`p-2 px-3 rounded-lg text-xs flex items-center gap-1.5 ${
                        testGeminiResult.success
                          ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                          : "bg-destructive/10 text-destructive border border-destructive/30"
                      }`}
                    >
                      {testGeminiResult.success ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{testGeminiResult.message}</span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Cloudflare Workers AI Image Engine */}
            <Card className="border-border/60 shadow-md">
              <CardHeader className="p-4 sm:p-5 border-b border-border/40 pb-4">
                <CardTitle className="text-sm font-bold flex items-center justify-between text-foreground">
                  <span className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-amber-500" />
                    Cloudflare Workers AI (FLUX.1 Schnell — 10,000 Free Neurons/Day)
                  </span>
                  <Badge variant="outline" className="text-[10px] text-emerald-400 border-emerald-500/30 font-mono">
                    100% Free Daily
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 sm:p-6 space-y-4 text-xs">
                <p className="text-muted-foreground leading-relaxed">
                  Powers ultra-photorealistic image generation (<code className="text-amber-400">/image</code>, <code className="text-amber-400">/draw</code>) via Cloudflare Workers AI with zero monthly cost.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground">Cloudflare Account ID</label>
                    <Input
                      type="text"
                      value={cfAccountId}
                      onChange={(e) => setCfAccountId(e.target.value)}
                      placeholder="e.g. 1a2b3c4d5e6f..."
                      className="font-mono text-xs h-9"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground">Cloudflare API Token</label>
                    <Input
                      type="password"
                      value={cfApiToken}
                      onChange={(e) => setCfApiToken(e.target.value)}
                      placeholder="Workers AI Token (Read/Edit)..."
                      className="font-mono text-xs h-9"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">FLUX Image Model</label>
                  <Input
                    type="text"
                    value={cfImageModel}
                    onChange={(e) => setCfImageModel(e.target.value)}
                    placeholder="@cf/black-forest-labs/flux-1-schnell"
                    className="font-mono text-xs h-9"
                  />
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleTestCloudflare}
                    disabled={testingCf || !cfAccountId.trim() || !cfApiToken.trim()}
                    className="h-9 text-xs gap-1.5 text-amber-400 border-amber-400/30 hover:bg-amber-500/10 cursor-pointer"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${testingCf ? "animate-spin" : ""}`} />
                    <span>{testingCf ? "Generating Test FLUX.1..." : "Test Cloudflare FLUX.1 Image"}</span>
                  </Button>

                  {testCfResult && (
                    <div
                      className={`p-2 px-3 rounded-lg text-xs flex items-center gap-1.5 ${
                        testCfResult.success
                          ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/30"
                          : "bg-destructive/10 text-destructive border border-destructive/30"
                      }`}
                    >
                      {testCfResult.success ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{testCfResult.message}</span>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* TTS Voice Engine */}
            <Card className="border-border/60 shadow-md">
              <CardHeader className="p-4 sm:p-5 border-b border-border/40 pb-4">
                <CardTitle className="text-sm font-bold flex items-center gap-2 text-foreground">
                  <Mic className="w-4 h-4 text-amber-500" />
                  Text-to-Speech (TTS) Voice Engine
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 sm:p-6 space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">Primary TTS Engine</label>
                  <select
                    value={ttsEngine}
                    onChange={(e) => setTtsEngine(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    <option value="gemini">Google Gemini Flash TTS (Natural Human Cadence)</option>
                    <option value="edge">Microsoft Edge Neural TTS (Multi-Dialect Neural Voice)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">Microsoft Edge Neural Voice</label>
                  <select
                    value={edgeTtsVoice}
                    onChange={(e) => setEdgeTtsVoice(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-amber-500"
                  >
                    <option value="bn-IN-TanishaaNeural">bn-IN-TanishaaNeural (Indian Bengali - Female, Kolkata)</option>
                    <option value="bn-IN-BashkarNeural">bn-IN-BashkarNeural (Indian Bengali - Male, Kolkata)</option>
                    <option value="bn-BD-NabanitaNeural">bn-BD-NabanitaNeural (Bangladesh Bengali - Female)</option>
                    <option value="bn-BD-PradeepNeural">bn-BD-PradeepNeural (Bangladesh Bengali - Male)</option>
                    <option value="en-IN-NeerjaNeural">en-IN-NeerjaNeural (Indian English - Female)</option>
                    <option value="en-US-JennyNeural">en-US-JennyNeural (US English - Female)</option>
                    <option value="hi-IN-SwaraNeural">hi-IN-SwaraNeural (Hindi - Female)</option>
                  </select>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Column: System Defaults & Save Button (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            <Card className="border-border/60 shadow-md">
              <CardHeader className="p-4 border-b border-border/40 pb-3">
                <CardTitle className="text-xs font-bold text-foreground">System Defaults & Storage</CardTitle>
              </CardHeader>
              <CardContent className="p-4 space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">Platform Timezone</label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-xl bg-background border border-border/60 text-xs font-semibold"
                  >
                    <option value="Asia/Kolkata">Asia/Kolkata (IST, UTC +05:30)</option>
                    <option value="UTC">UTC (Universal Coordinated Time)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground">Media File Retention (Days)</label>
                  <Input
                    type="number"
                    min={1}
                    max={365}
                    value={mediaRetention}
                    onChange={(e) => setMediaRetention(Number(e.target.value))}
                    className="h-9 text-xs font-mono"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={saving}
                  className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl shadow-md cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5 mr-1.5" />
                  <span>{saving ? "Saving Settings..." : "Save Platform Settings"}</span>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </form>

      {/* Gemini Key Usage & Health Statistics Table */}
      <Card className="border-border/60 shadow-md overflow-hidden">
        <CardHeader className="p-4 sm:p-5 border-b border-border/40 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
              <Activity className="w-5 h-5" />
            </div>
            <div>
              <CardTitle className="text-sm font-bold text-foreground">
                Gemini API Key Usage & Health Statistics
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Real-time round-robin telemetry, rate limits, quota health, and dispatch success metrics.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={loadKeyMetrics}
              disabled={loadingMetrics}
              className="h-8 text-xs gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingMetrics ? "animate-spin text-indigo-400" : ""}`} />
              <span>Refresh</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleResetMetrics}
              className="h-8 text-xs gap-1.5 text-destructive border-destructive/30 hover:bg-destructive/10 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Reset Stats</span>
            </Button>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-5 space-y-4">
          {/* KPI Stat Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-muted/20 border border-border/50">
              <span className="text-[10px] uppercase font-bold font-mono text-muted-foreground block">
                Keys in Pool
              </span>
              <span className="text-xl font-black font-mono text-foreground mt-1 block">
                {keyMetrics.length > 0 ? keyMetrics.length : geminiApiKey.split(/[\n,]+/).filter((k) => k.trim()).length}
              </span>
              <span className="text-[10px] text-muted-foreground">Active rotation slots</span>
            </div>

            <div className="p-3.5 rounded-xl bg-muted/20 border border-border/50">
              <span className="text-[10px] uppercase font-bold font-mono text-muted-foreground block">
                Total Dispatched
              </span>
              <span className="text-xl font-black font-mono text-primary mt-1 block">
                {keyMetrics.reduce((acc, k) => acc + Number(k.total_calls ?? k.total ?? 0), 0).toLocaleString()}
              </span>
              <span className="text-[10px] text-muted-foreground">Processed API requests</span>
            </div>

            <div className="p-3.5 rounded-xl bg-muted/20 border border-border/50">
              <span className="text-[10px] uppercase font-bold font-mono text-muted-foreground block">
                Success Rate
              </span>
              {(() => {
                const total = keyMetrics.reduce((acc, k) => acc + Number(k.total_calls ?? k.total ?? 0), 0)
                const succ = keyMetrics.reduce((acc, k) => acc + Number(k.success_count ?? k.success ?? 0), 0)
                const rate = total > 0 ? Math.round((succ / total) * 100) : 100
                return (
                  <>
                    <span className={`text-xl font-black font-mono mt-1 block ${rate >= 90 ? "text-emerald-400" : rate >= 70 ? "text-amber-400" : "text-destructive"}`}>
                      {rate}%
                    </span>
                    <span className="text-[10px] text-muted-foreground">{succ.toLocaleString()} successful calls</span>
                  </>
                )
              })()}
            </div>

            <div className="p-3.5 rounded-xl bg-muted/20 border border-border/50">
              <span className="text-[10px] uppercase font-bold font-mono text-muted-foreground block">
                Errors & Failures
              </span>
              {(() => {
                const failed = keyMetrics.reduce((acc, k) => acc + Number(k.fail_count ?? k.failed ?? 0), 0)
                return (
                  <>
                    <span className={`text-xl font-black font-mono mt-1 block ${failed > 0 ? "text-destructive" : "text-muted-foreground"}`}>
                      {failed.toLocaleString()}
                    </span>
                    <span className="text-[10px] text-muted-foreground">{failed === 0 ? "Zero rate limit drops" : "Exceptions encountered"}</span>
                  </>
                )
              })()}
            </div>
          </div>

          {/* Metrics Table */}
          <div className="border border-border/60 rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-muted/40 border-b border-border/50 text-[10px] font-mono text-muted-foreground uppercase">
                    <th className="py-3 px-4">API Key (Masked)</th>
                    <th className="py-3 px-4 text-center">Total Calls</th>
                    <th className="py-3 px-4 text-center">Success</th>
                    <th className="py-3 px-4 text-center">Failed</th>
                    <th className="py-3 px-4 text-center">Success Rate</th>
                    <th className="py-3 px-4">Last Model Used</th>
                    <th className="py-3 px-4">Last Active</th>
                    <th className="py-3 px-4 text-right">Health Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/20 font-mono">
                  {loadingMetrics ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-muted-foreground">
                        <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-400" />
                        <span>Benchmarking Gemini API key rotation health...</span>
                      </td>
                    </tr>
                  ) : keyMetrics.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-muted-foreground font-sans">
                        <Key className="w-8 h-8 mx-auto mb-2 opacity-30 text-indigo-400" />
                        <span className="block font-medium text-foreground text-xs">No key telemetry recorded yet.</span>
                        <span className="text-[11px] text-muted-foreground mt-0.5 block">
                          Dispatched AI queries will automatically benchmark latency, model tags, and quota health here.
                        </span>
                      </td>
                    </tr>
                  ) : (
                    keyMetrics.map((k, idx) => {
                      const total = Number(k.total_calls ?? k.total ?? 0)
                      const success = Number(k.success_count ?? k.success ?? 0)
                      const fail = Number(k.fail_count ?? k.failed ?? 0)
                      const rate = total > 0 ? Math.round((success / total) * 100) : 100
                      const maskedKey = k.api_key_masked || k.maskedKey || `Key #${idx + 1}`
                      const model = k.last_model_used || k.lastModel || "gemini-3.5-flash-lite"
                      const lastDate = k.last_used_at || k.lastUsed
                        ? new Date(k.last_used_at || k.lastUsed!).toLocaleString("en-IN")
                        : "Standby"
                      const isHealthy = fail === 0 && total > 0
                      const isStandby = total === 0
                      const isDegraded = rate >= 80 && fail > 0

                      return (
                        <tr key={k.id || idx} className="hover:bg-muted/30 transition-colors">
                          <td className="py-3 px-4">
                            <div className="flex items-center gap-2">
                              <Key className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                              <div>
                                <span className="font-bold text-emerald-400 font-mono block">
                                  {maskedKey}
                                </span>
                                {k.last_error && (
                                  <span className="text-[10px] text-destructive block font-sans truncate max-w-[200px]" title={k.last_error}>
                                    {k.last_error}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className="px-2 py-0.5 rounded-md bg-muted/60 text-foreground font-bold">
                              {total}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center text-emerald-400 font-bold">
                            {success}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className={fail > 0 ? "text-destructive font-bold" : "text-muted-foreground"}>
                              {fail}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-bold ${
                                rate >= 90
                                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                  : rate >= 70
                                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                  : "bg-destructive/10 text-destructive border-destructive/30"
                              }`}
                            >
                              {rate}%
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-sky-400 text-[11px] font-sans">
                            <Badge variant="outline" className="text-[10px] font-mono border-sky-500/30 bg-sky-500/5 text-sky-400">
                              {model}
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-muted-foreground text-[11px] font-mono">
                            {lastDate}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <Badge
                              variant="outline"
                              className={`text-[10px] py-0.5 px-2 font-bold inline-flex items-center gap-1 ${
                                isHealthy
                                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                  : isStandby
                                  ? "bg-sky-500/10 text-sky-400 border-sky-500/30"
                                  : isDegraded
                                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                  : "bg-destructive/10 text-destructive border-destructive/30"
                              }`}
                            >
                              {isHealthy ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                                  <span>Healthy</span>
                                </>
                              ) : isStandby ? (
                                <>
                                  <Clock className="w-3 h-3 text-sky-400" />
                                  <span>Standby</span>
                                </>
                              ) : isDegraded ? (
                                <>
                                  <AlertTriangle className="w-3 h-3 text-amber-400" />
                                  <span>Degraded</span>
                                </>
                              ) : (
                                <>
                                  <XCircle className="w-3 h-3 text-destructive" />
                                  <span>Attention</span>
                                </>
                              )}
                            </Badge>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
