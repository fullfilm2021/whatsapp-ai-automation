import { useState, useEffect, useMemo } from "react"
import { Link } from "react-router-dom"
import {
  Sparkles,
  TrendingUp,
  Bug,
  Search,
  Calendar,
  Tag,
  ArrowLeft,
  Bot,
  ExternalLink,
  CheckCircle2,
  Filter,
  Copy,
  Check,
  Activity,
  ArrowRight,
  X
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { isTokenValid } from "@/lib/auth"

interface ChangelogEntry {
  version: string
  date: string
  category: "new" | "improved" | "fixed" | string
  title: string
  summary: string
  highlights?: string[]
}

export function Changelog() {
  const [entries, setEntries] = useState<ChangelogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [categoryFilter, setCategoryFilter] = useState<string>("all")
  const [copiedVersion, setCopiedVersion] = useState<string | null>(null)
  const isLoggedIn = isTokenValid()

  useEffect(() => {
    // Robust multi-source fetch for changelog.json
    const loadChangelog = async () => {
      const candidates = ["/changelog.json", "/v2/changelog.json", "/public/changelog.json"]
      for (const url of candidates) {
        try {
          const res = await fetch(url)
          if (res.ok) {
            const data: ChangelogEntry[] = await res.json()
            if (Array.isArray(data) && data.length > 0) {
              setEntries(data)
              setLoading(false)
              return
            }
          }
        } catch (e) {
          // try next candidate
        }
      }
      console.error("All changelog endpoints failed")
      setLoading(false)
    }

    loadChangelog()
  }, [])

  const copyVersion = (ver: string) => {
    navigator.clipboard.writeText(ver)
    setCopiedVersion(ver)
    setTimeout(() => setCopiedVersion(null), 2000)
  }

  const categoryCounts = useMemo(() => {
    const counts = { all: entries.length, new: 0, improved: 0, fixed: 0 }
    entries.forEach((e) => {
      if (e.category === "new") counts.new++
      else if (e.category === "improved") counts.improved++
      else if (e.category === "fixed") counts.fixed++
    })
    return counts
  }, [entries])

  const filteredEntries = useMemo(() => {
    return entries.filter((entry) => {
      // Category match
      if (categoryFilter !== "all" && entry.category !== categoryFilter) {
        return false
      }
      // Search match
      if (search.trim()) {
        const q = search.toLowerCase()
        const inVersion = entry.version.toLowerCase().includes(q)
        const inTitle = entry.title.toLowerCase().includes(q)
        const inSummary = entry.summary.toLowerCase().includes(q)
        const inHighlights = entry.highlights?.some((h) => h.toLowerCase().includes(q))
        return inVersion || inTitle || inSummary || inHighlights
      }
      return true
    })
  }, [entries, search, categoryFilter])

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col selection:bg-emerald-500/30">
      
      {/* Top Navbar */}
      <header className="sticky top-0 z-50 border-b border-border/50 bg-background/85 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Link
              to="/landing"
              className="w-9 h-9 rounded-xl border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/40 transition"
              title="Back to Landing"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <Link to="/" className="flex items-center gap-2.5 text-decoration-none">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#25D366] to-[#128C7E] flex items-center justify-center text-white shadow shadow-emerald-500/20">
                <Bot className="w-5 h-5 fill-white/20" />
              </div>
              <span className="font-extrabold text-sm tracking-tight text-foreground font-heading">
                WA Platform
              </span>
              <Badge variant="outline" className="text-[10px] uppercase font-mono text-emerald-500 border-emerald-500/30 bg-emerald-500/10">
                Changelog
              </Badge>
            </Link>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {isLoggedIn ? (
              <Button asChild size="sm" className="min-h-[40px] bg-[#25D366] hover:bg-[#20ba5a] text-black font-bold text-xs rounded-full px-3.5 sm:px-4 shadow-sm active:scale-95 transition-all">
                <Link to="/dashboard">
                  <span>Dashboard</span>
                  <ArrowRight className="w-3.5 h-3.5 ml-1" />
                </Link>
              </Button>
            ) : (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <Button asChild variant="ghost" size="sm" className="text-xs font-semibold px-2.5 sm:px-4 rounded-full min-h-[40px] text-muted-foreground hover:text-foreground">
                  <Link to="/login">Sign In</Link>
                </Button>
                <Button asChild size="sm" className="min-h-[40px] bg-[#25D366] hover:bg-[#20ba5a] text-black font-bold text-xs rounded-full px-3 sm:px-4 shadow-sm active:scale-95 transition-all shrink-0">
                  <Link to="/register">
                    <span className="hidden sm:inline">Get Started Free</span>
                    <span className="sm:hidden">Start Free</span>
                    <ArrowRight className="w-3.5 h-3.5 ml-1" />
                  </Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Hero Header */}
      <section className="relative pt-12 pb-10 border-b border-border/40 overflow-hidden bg-muted/10">
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[250px] bg-emerald-500/10 blur-3xl pointer-events-none rounded-full" />
        
        <div className="max-w-4xl mx-auto px-4 text-center relative z-10 space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 text-xs font-semibold">
            <Activity className="w-3.5 h-3.5" />
            <span>Product Updates &amp; Release History</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-foreground font-heading">
            What's New in{" "}
            <span className="bg-gradient-to-r from-[#25D366] via-teal-400 to-cyan-400 bg-clip-text text-transparent">
              WA Platform
            </span>
          </h1>

          <p className="text-xs sm:text-sm text-muted-foreground max-w-xl mx-auto leading-relaxed">
            Follow our latest features, Gemini AI enhancements, performance optimizations, and platform improvements.
          </p>

          {/* Search & Filter Controls (Clean Stacked Layout) */}
          <div className="pt-4 max-w-xl mx-auto space-y-3.5">
            {/* Row 1: Search Bar with Clear Button */}
            <div className="relative max-w-md mx-auto">
              <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search releases (e.g. Gemini, PDF, TTS)..."
                className="w-full bg-card/90 border border-border/80 text-foreground placeholder:text-muted-foreground text-xs pl-9 pr-9 py-2.5 rounded-full focus:outline-none focus:ring-1 focus:ring-emerald-500 shadow-sm transition"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 rounded-full hover:bg-muted/50 transition"
                  title="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Row 2: Filter Pills - Perfectly Centered, Responsive & Fluid */}
            <div className="flex items-center justify-center w-full px-1">
              <div className="inline-flex items-center gap-1 p-1 rounded-full bg-card/90 border border-border/80 shadow-sm max-w-full overflow-x-auto scrollbar-none">
                {[
                  { key: "all", label: "All", count: categoryCounts.all },
                  { key: "new", label: "New", count: categoryCounts.new, icon: Sparkles },
                  { key: "improved", label: "Improved", count: categoryCounts.improved, icon: TrendingUp },
                  { key: "fixed", label: "Fixed", count: categoryCounts.fixed, icon: Bug },
                ].map((f) => {
                  const Icon = f.icon
                  const isActive = categoryFilter === f.key
                  return (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setCategoryFilter(f.key)}
                      className={`px-2.5 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-xs font-semibold flex items-center gap-1 sm:gap-1.5 transition-all whitespace-nowrap active:scale-95 ${
                        isActive
                          ? "bg-[#25D366] text-black shadow-sm font-bold"
                          : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                      }`}
                    >
                      {Icon && <Icon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />}
                      <span>{f.label}</span>
                      <span
                        className={`text-[9px] sm:text-[10px] px-1.5 py-0.2 rounded-full font-mono font-medium ${
                          isActive
                            ? "bg-black/15 text-black font-bold"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {f.count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Changelog Timeline Feed */}
      <main className="max-w-4xl mx-auto px-4 py-12 flex-1 w-full">
        {loading ? (
          <div className="py-20 text-center space-y-3">
            <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs text-muted-foreground font-mono">Loading product updates...</p>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="py-20 text-center space-y-4 bg-card/40 rounded-3xl border border-border p-8">
            <div className="w-12 h-12 rounded-2xl bg-muted/60 flex items-center justify-center text-muted-foreground mx-auto">
              <Search className="w-6 h-6" />
            </div>
            <h3 className="font-bold text-base text-foreground font-heading">No matching updates found</h3>
            <p className="text-xs text-muted-foreground max-w-sm mx-auto">
              Try adjusting your search query or reset category filters.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearch("")
                setCategoryFilter("all")
              }}
              className="text-xs rounded-full"
            >
              Reset Filters
            </Button>
          </div>
        ) : (
          <div className="space-y-8 relative">
            {/* Continuous Vertical Timeline Spine Track */}
            <div className="absolute top-7 bottom-8 left-4 sm:left-6 -translate-x-1/2 w-0.5 bg-gradient-to-b from-emerald-500 via-border/80 to-border/20 rounded-full pointer-events-none" />

            {filteredEntries.map((entry, idx) => {
              const isNew = entry.category === "new"
              const isImproved = entry.category === "improved"
              const isFixed = entry.category === "fixed"
              const isLatest = idx === 0

              return (
                <div key={idx} className="relative pl-10 sm:pl-14 group">
                  {/* Horizontal Connector Branch from Spine to Card (Desktop) */}
                  <div className="hidden sm:block absolute left-6 top-7 w-8 h-px bg-border/80 group-hover:bg-emerald-500/60 transition-colors" />

                  {/* Timeline Node Marker */}
                  <div className="absolute left-4 sm:left-6 -translate-x-1/2 top-5 z-10 flex items-center justify-center">
                    {/* Subtle pulse ring on latest release */}
                    {isLatest && (
                      <span className="absolute w-6 h-6 rounded-full bg-emerald-500/25 animate-ping pointer-events-none" />
                    )}
                    <div
                      className={`w-5 h-5 rounded-full border-2 bg-background flex items-center justify-center shadow-md transition-all duration-200 group-hover:scale-125 ${
                        isNew
                          ? "border-emerald-500 shadow-emerald-500/30 ring-4 ring-background"
                          : isImproved
                          ? "border-cyan-500 shadow-cyan-500/30 ring-4 ring-background"
                          : "border-amber-500 shadow-amber-500/30 ring-4 ring-background"
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full transition-transform group-hover:scale-110 ${
                          isNew ? "bg-emerald-500" : isImproved ? "bg-cyan-500" : "bg-amber-500"
                        }`}
                      />
                    </div>
                  </div>

                  {/* Card Content */}
                  <Card className="p-6 sm:p-7 bg-card/70 border-border/70 hover:border-emerald-500/40 transition-all shadow-md hover:shadow-xl rounded-2xl space-y-4">
                    {/* Top Row: Version, Date, Category Badge */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border/40">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-base sm:text-lg font-mono text-foreground font-heading">
                          {entry.version}
                        </span>
                        <button
                          type="button"
                          onClick={() => copyVersion(entry.version)}
                          className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-muted/50 transition"
                          title="Copy version tag"
                        >
                          {copiedVersion === entry.version ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center gap-2.5">
                        <span className="text-xs text-muted-foreground font-mono flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-muted-foreground/70" />
                          {entry.date}
                        </span>

                        {isNew && (
                          <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/30 text-[10px] font-bold uppercase tracking-wider gap-1">
                            <Sparkles className="w-3 h-3" />
                            New
                          </Badge>
                        )}
                        {isImproved && (
                          <Badge className="bg-cyan-500/15 text-cyan-500 border-cyan-500/30 text-[10px] font-bold uppercase tracking-wider gap-1">
                            <TrendingUp className="w-3 h-3" />
                            Improved
                          </Badge>
                        )}
                        {isFixed && (
                          <Badge className="bg-amber-500/15 text-amber-500 border-amber-500/30 text-[10px] font-bold uppercase tracking-wider gap-1">
                            <Bug className="w-3 h-3" />
                            Fixed
                          </Badge>
                        )}
                      </div>
                    </div>

                    {/* Title & Summary */}
                    <div className="space-y-2">
                      <h2 className="text-lg sm:text-xl font-bold text-foreground font-heading leading-snug">
                        {entry.title}
                      </h2>
                      <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                        {entry.summary}
                      </p>
                    </div>

                    {/* Highlights Bullet List */}
                    {entry.highlights && entry.highlights.length > 0 && (
                      <div className="pt-2 bg-muted/20 rounded-xl p-4 border border-border/40">
                        <h4 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground font-mono mb-2.5">
                          Key Highlights
                        </h4>
                        <ul className="space-y-2 text-xs text-muted-foreground">
                          {entry.highlights.map((h, hIdx) => (
                            <li key={hIdx} className="flex items-start gap-2">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                              <span className="text-foreground/90 leading-snug">{h}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </Card>
                </div>
              )
            })}
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="mt-auto border-t border-border/50 py-8 bg-card/40 text-xs text-muted-foreground">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <p>© 2026 WA Platform (wa.tvgo.buzz). All releases are signed and verified.</p>
          <div className="flex items-center gap-4">
            <Link to="/landing" className="hover:text-foreground">Landing Page</Link>
            <Link to="/api-docs" className="hover:text-foreground">API Docs</Link>
            <a
              href="https://wa.me/918016181551"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-emerald-500 text-foreground font-medium"
            >
              Contact Support
            </a>
          </div>
        </div>
      </footer>

    </div>
  )
}

export default Changelog