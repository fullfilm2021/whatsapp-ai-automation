import { NavLink, Link } from "react-router-dom"
import { getAuthUser, isUserAdmin, clearAuthAndLogout } from "@/lib/auth"
import { APP_VERSION, useAppVersion } from "@/config/version"
import {
  LayoutDashboard,
  Smartphone,
  RefreshCw,
  Printer,
  MessageSquare,
  MessagesSquare,
  Send,
  Contact,
  EyeOff,
  Megaphone,
  FileText,
  Brain,
  LineChart,
  Clock,
  Gift,
  GraduationCap,
  Key,
  Bell,
  FileCode,
  ShieldBan,
  BookOpen,
  Users,
  Settings,
  HelpCircle,
  ChevronRight,
  LogOut,
  Sparkles,
  X,
  ShoppingBag,
  Map,
  UserCircle,
} from "lucide-react"

interface NavItem {
  name: string
  href: string
  icon: any
  adminOnly?: boolean
  badge?: string
}

interface NavSection {
  title: string
  items: NavItem[]
}

const NAVIGATION: NavSection[] = [
  {
    title: "Operations",
    items: [
      { name: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
      { name: "Sessions", href: "/sessions", icon: Smartphone },
      { name: "বাংলার ভূমি", href: "/banglarbhumi", icon: Map, badge: "GIS", adminOnly: true },
      { name: "Print Queue", href: "/print-queue", icon: Printer, adminOnly: true },
    ],
  },
  {
    title: "Communication",
    items: [
      { name: "Live Chat", href: "/live-chat", icon: MessagesSquare },
      { name: "Messages", href: "/messages", icon: Send },
      { name: "Contacts", href: "/contacts", icon: Contact },
      { name: "Status Saver", href: "/status-saver", icon: EyeOff, badge: "Ghost" },
    ],
  },
  {
    title: "Automation & AI",
    items: [
      { name: "Broadcast", href: "/broadcast", icon: Megaphone },
      { name: "PDF Knowledge Base", href: "/knowledge-base", icon: FileText, badge: "RAG" },
      { name: "Chat Memory", href: "/chat-memory", icon: Brain, adminOnly: true },
      { name: "AI Analytics", href: "/ai-analytics", icon: LineChart, adminOnly: true },
      { name: "Reminders", href: "/reminders", icon: Clock },
      { name: "Special Greetings", href: "/special-greetings", icon: Gift },
      { name: "Office Job Alerts", href: "/office-alerts", icon: GraduationCap, adminOnly: true },
      { name: "Affiliate Deals Hub", href: "/affiliate", icon: ShoppingBag, adminOnly: true, badge: "Earn" },
    ],
  },
  {
    title: "Developer & Tools",
    items: [
      { name: "API Keys", href: "/apikeys", icon: Key },
      { name: "Webhooks", href: "/webhooks", icon: Bell },
      { name: "Templates", href: "/templates", icon: FileCode },
      { name: "Ignored Numbers", href: "/ignored-numbers", icon: ShieldBan },
      { name: "API Docs", href: "/api-docs", icon: BookOpen },
    ],
  },
  {
    title: "Platform & System",
    items: [
      { name: "User Management", href: "/users", icon: Users, adminOnly: true },
      { name: "Settings", href: "/settings", icon: Settings, adminOnly: true },
      { name: "My Profile & Billing", href: "/profile", icon: UserCircle },
      { name: "User Guide", href: "/guide", icon: HelpCircle },
    ],
  },
]

interface SidebarProps {
  onCloseMobile?: () => void
}

export function Sidebar({ onCloseMobile }: SidebarProps) {
  const user = getAuthUser()
  const isAdmin = isUserAdmin()
  const appVersion = useAppVersion()

  const handleLogout = () => {
    clearAuthAndLogout("/v2/login")
  }

  return (
    <aside className="w-full lg:w-64 border-r border-border/40 bg-card/95 lg:bg-card/60 backdrop-blur-xl flex flex-col h-full lg:h-screen select-none">
      {/* Brand Header */}
      <div className="h-16 px-4 sm:px-5 border-b border-border/40 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#44c497] to-[#186049] flex items-center justify-center text-white shadow-lg shadow-emerald-500/20">
            <Sparkles className="w-5 h-5 fill-white/20" />
          </div>
          <div>
            <h1 className="font-bold text-sm tracking-tight flex items-center gap-1.5 text-foreground">
              WA Platform
              <Link
                to="/changelog"
                className="text-[10px] font-mono tracking-wider px-1.5 py-0.5 rounded bg-primary/15 text-primary font-semibold border border-primary/20 hover:bg-primary/25 hover:border-primary/40 transition cursor-pointer"
                title="View Changelog & Release Notes"
              >
                {appVersion}
              </Link>
            </h1>
            <p className="text-[11px] text-muted-foreground font-mono">Gemini Multilingual AI</p>
          </div>
        </div>

        {/* Mobile close button */}
        {onCloseMobile && (
          <button
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 rounded-lg hover:bg-muted text-muted-foreground transition-colors cursor-pointer"
            title="Close menu"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Nav List Scroll */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAVIGATION.map((section) => {
          const visibleItems = section.items.filter(
            (item) => !item.adminOnly || isAdmin
          )
          if (visibleItems.length === 0) return null

          return (
            <div key={section.title} className="space-y-1.5">
              <div className="px-3 text-[10px] font-bold uppercase tracking-widest text-muted-foreground/70">
                {section.title}
              </div>
              <div className="space-y-1">
                {visibleItems.map((item) => {
                  const Icon = item.icon
                  return (
                    <NavLink
                      key={item.name}
                      to={item.href}
                      onClick={onCloseMobile}
                      className={({ isActive }) =>
                        `group flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-medium transition-all ${
                          isActive
                            ? "bg-secondary text-primary font-bold shadow-2xs border border-primary/30"
                            : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                        }`
                      }
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 bg-accent/60 text-primary dark:bg-muted dark:text-primary">
                          <Icon className="w-3.5 h-3.5" />
                        </div>
                        <span className="truncate">{item.name}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.badge && (
                          <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-primary/15 text-primary">
                            {item.badge}
                          </span>
                        )}
                        <ChevronRight className="w-3 h-3 text-muted-foreground/30 group-hover:text-foreground group-hover:translate-x-0.5 transition-all" />
                      </div>
                    </NavLink>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>

      {/* Footer Profile, Version & Logout */}
      <div className="p-3 border-t border-border/40 space-y-2">
        <button
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-destructive hover:bg-destructive/10 rounded-lg transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
        <div className="flex items-center justify-between px-2 pt-0.5 text-[10px] text-muted-foreground/60 font-mono select-none">
          <span>Platform</span>
          <Link to="/changelog" className="text-emerald-500/80 hover:text-emerald-400 font-semibold transition cursor-pointer" title="View Changelog & Release Notes">{appVersion} • Live</Link>
        </div>
      </div>
    </aside>
  )
}
