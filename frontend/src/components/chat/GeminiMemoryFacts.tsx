import React, { useMemo } from "react"
import {
  Sparkles,
  BrainCircuit,
  Languages,
  Target,
  FileText,
  FileCheck,
  MessageSquare,
  Tag,
  Briefcase,
  User,
  Calendar,
  Compass,
  CheckCircle2,
  Info
} from "lucide-react"
import { WhatsAppMarkdown } from "./WhatsAppMarkdown"
import { cn } from "@/lib/utils"

export interface GeminiMemoryFactsProps {
  summary: string | null | undefined
  officeCustomer?: any | null
  className?: string
  hidePortalDuplicates?: boolean
}

interface ParsedTrait {
  key: string
  value: string
}

interface ParsedPortalField {
  key: string
  value: string
}

export function parseGeminiMemory(text: string | null | undefined) {
  if (!text || typeof text !== "string") {
    return { traits: [], portalFields: [], recentApps: [], freeform: [] }
  }

  let portalPart = ""
  let aiPart = text

  if (/\[Chat Memory Insights\]:?/i.test(text)) {
    const parts = text.split(/\[Chat Memory Insights\]:?/i)
    portalPart = parts[0] || ""
    aiPart = parts.slice(1).join("\n") || ""
  } else if (/\[Verified Office Portal Profile:[^\]]+\]/i.test(text)) {
    const match = text.match(/(?:(?<=\s)[*•-]\s+\*\*|\n[*•-]\s+\*\*|\n\*\*)/)
    if (match && match.index !== undefined) {
      portalPart = text.slice(0, match.index)
      aiPart = text.slice(match.index)
    } else {
      portalPart = text
      aiPart = ""
    }
  }

  // Parse AI part
  const rawAiItems = aiPart
    .split(/(?:(?<=\S)\s+(?=[*•-]\s+)|\r?\n)/)
    .map((s) => s.trim())
    .filter(Boolean)

  const traits: ParsedTrait[] = []
  const freeform: string[] = []

  for (let item of rawAiItems) {
    // Strip leading bullet symbols (*, •, -)
    item = item.replace(/^[*•-]\s*/, "").trim()
    if (!item || item.toLowerCase().includes("no additional insights")) continue

    // Match **Key:** Value or Key: Value
    const kvMatch = item.match(/^(?:\*\*)?([^*\n:]+?)(?:\*\*)?:\s*(.+)$/)
    if (kvMatch && kvMatch[1].trim().length < 40) {
      const key = kvMatch[1].replace(/^\*+|\*+$/g, "").trim()
      const val = kvMatch[2].replace(/^\*+|\*+$/g, "").trim()
      traits.push({ key, value: val })
    } else {
      freeform.push(item)
    }
  }

  // Parse Portal part
  const recentApps: string[] = []
  const portalFields: ParsedPortalField[] = []
  if (portalPart) {
    const portalLines = portalPart
      .replace(/\[Verified Office Portal Profile:[^\]]+\]/gi, "")
      .split(/(?:[•*]\s*|\r?\n)/)
      .map((l) => l.trim())
      .filter(Boolean)

    for (const pl of portalLines) {
      const match = pl.match(/^([^:]+):\s*(.+)$/)
      if (match) {
        const key = match[1].trim()
        const val = match[2].trim()
        if (/recent (?:office )?applications?/i.test(key)) {
          const apps = val.split(/,\s*(?=Application\b|Ref:)/).map((a) => a.trim()).filter(Boolean)
          recentApps.push(...apps)
        } else {
          portalFields.push({ key, value: val })
        }
      }
    }
  }

  return { traits, portalFields, recentApps, freeform }
}

function getTraitIconConfig(key: string) {
  const k = key.toLowerCase()
  if (k.includes("interest") || k.includes("request") || k.includes("inquir") || k.includes("intent") || k.includes("need")) {
    return {
      Icon: Target,
      color: "text-amber-600 dark:text-amber-400",
      bg: "bg-amber-500/10 dark:bg-amber-500/20",
      badge: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-800/40"
    }
  }
  if (k.includes("language") || k.includes("bilingual") || k.includes("tongue") || k.includes("dialect")) {
    return {
      Icon: Languages,
      color: "text-emerald-600 dark:text-emerald-400",
      bg: "bg-emerald-500/10 dark:bg-emerald-500/20",
      badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800/40"
    }
  }
  if (k.includes("style") || k.includes("tone") || k.includes("communicat") || k.includes("behavior")) {
    return {
      Icon: MessageSquare,
      color: "text-purple-600 dark:text-purple-400",
      bg: "bg-purple-500/10 dark:bg-purple-500/20",
      badge: "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border-purple-300 dark:border-purple-800/40"
    }
  }
  if (k.includes("exam") || k.includes("job") || k.includes("tag") || k.includes("enrol")) {
    return {
      Icon: Tag,
      color: "text-blue-600 dark:text-blue-400",
      bg: "bg-blue-500/10 dark:bg-blue-500/20",
      badge: "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border-blue-300 dark:border-blue-800/40"
    }
  }
  if (k.includes("order") || k.includes("payment") || k.includes("price") || k.includes("fee") || k.includes("business")) {
    return {
      Icon: Briefcase,
      color: "text-indigo-600 dark:text-indigo-400",
      bg: "bg-indigo-500/10 dark:bg-indigo-500/20",
      badge: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-300 dark:border-indigo-800/40"
    }
  }
  return {
    Icon: Sparkles,
    color: "text-sky-600 dark:text-sky-400",
    bg: "bg-sky-500/10 dark:bg-sky-500/20",
    badge: "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-300 dark:border-sky-800/40"
  }
}

export function GeminiMemoryFacts({
  summary,
  officeCustomer,
  className = "",
  hidePortalDuplicates = true
}: GeminiMemoryFactsProps) {
  const { traits, portalFields, recentApps, freeform } = useMemo(() => {
    return parseGeminiMemory(summary)
  }, [summary])

  // Combine recent applications from summary parsing and officeCustomer prop
  const allRecentApps = useMemo(() => {
    const list: string[] = []
    const seen = new Set<string>()

    const add = (item: string) => {
      const clean = item.trim()
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase())
        list.push(clean)
      }
    }

    recentApps.forEach(add)
    if (officeCustomer?.recentApplications && Array.isArray(officeCustomer.recentApplications)) {
      officeCustomer.recentApplications.forEach(add)
    }
    return list
  }, [recentApps, officeCustomer])

  const isEmpty = !summary && traits.length === 0 && allRecentApps.length === 0 && freeform.length === 0 && portalFields.length === 0

  return (
    <div
      className={cn(
        "rounded-2xl bg-slate-50/90 dark:bg-[#1f2c34] border border-slate-200/90 dark:border-white/10 p-3.5 space-y-3 shadow-sm transition-all",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-1 border-b border-slate-200/60 dark:border-white/5">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-sky-500/10 dark:bg-sky-400/20 flex items-center justify-center text-sky-600 dark:text-sky-400">
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div>
            <span className="font-bold text-xs text-slate-800 dark:text-zinc-100 flex items-center gap-1.5">
              Gemini Memory Facts
            </span>
          </div>
        </div>
        <span className="text-[10px] font-mono font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          AI Context
        </span>
      </div>

      {/* Empty State */}
      {isEmpty && (
        <div className="py-3 px-3 rounded-xl bg-slate-100/70 dark:bg-white/[0.02] text-center text-[11px] text-slate-500 dark:text-zinc-400 italic">
          No persistent long-term memory facts recorded yet for this customer. When customer chats with AI, memory automatically captures inquiries, student enrolments, or order details.
        </div>
      )}

      {/* AI Discovered Traits */}
      {traits.length > 0 && (
        <div className="space-y-2">
          {traits.map((trait, idx) => {
            const config = getTraitIconConfig(trait.key)
            const Icon = config.Icon
            return (
              <div
                key={idx}
                className="p-2.5 rounded-xl bg-white dark:bg-[#202c33] border border-slate-200/80 dark:border-white/5 space-y-1 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
              >
                <div className="flex items-center gap-1.5">
                  <div className={cn("w-5 h-5 rounded-md flex items-center justify-center shrink-0", config.bg)}>
                    <Icon className={cn("w-3 h-3", config.color)} />
                  </div>
                  <span className={cn("text-[11px] font-bold tracking-tight", config.color)}>
                    {trait.key}
                  </span>
                </div>
                <div className="text-[11px] text-slate-700 dark:text-zinc-200 leading-relaxed pl-6">
                  <WhatsAppMarkdown text={trait.value} />
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Recent Office Applications (if extracted or attached) */}
      {allRecentApps.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-zinc-400 flex items-center gap-1.5">
              <FileText className="w-3 h-3 text-sky-500" />
              <span>Recent Office Applications</span>
            </span>
            <span className="text-[9px] font-mono px-1.5 py-0.2 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 font-semibold">
              {allRecentApps.length}
            </span>
          </div>
          <div className="space-y-1.5">
            {allRecentApps.map((app, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 p-2 rounded-xl bg-sky-50/70 dark:bg-sky-500/10 border border-sky-200/70 dark:border-sky-500/20 text-[11px] text-slate-800 dark:text-zinc-200 shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
              >
                <FileCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                <span className="leading-snug font-medium">{app}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Unparsed / Freeform Notes */}
      {freeform.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          {freeform.map((note, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2 p-2.5 rounded-xl bg-white dark:bg-[#202c33] border border-slate-200/80 dark:border-white/5 text-[11px] text-slate-700 dark:text-zinc-300 leading-relaxed shadow-[0_1px_2px_rgba(0,0,0,0.02)]"
            >
              <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0 mt-0.5" />
              <div className="flex-1">
                <WhatsAppMarkdown text={note} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Verified Office Portal Fields (shown only if officeCustomer card is NOT rendered above) */}
      {(!officeCustomer || !hidePortalDuplicates) && portalFields.length > 0 && (
        <div className="p-2.5 rounded-xl bg-sky-50/60 dark:bg-sky-950/20 border border-sky-200/60 dark:border-sky-800/30 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-800 dark:text-sky-300 flex items-center gap-1.5">
            <User className="w-3 h-3 text-sky-600 dark:text-sky-400" />
            <span>Verified Office Profile Facts</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
            {portalFields.map((f, idx) => (
              <div
                key={idx}
                className="p-1.5 rounded-lg bg-white/80 dark:bg-white/5 border border-slate-200/60 dark:border-white/5"
              >
                <span className="text-[10px] text-slate-500 dark:text-zinc-400 block font-medium">
                  {f.key}
                </span>
                <span className="font-semibold text-slate-800 dark:text-zinc-100 truncate block">
                  {f.value}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
