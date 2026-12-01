import { useState, useEffect } from "react"
import { Sun, Moon, Wifi, WifiOff, ShieldCheck, Menu, LogOut } from "lucide-react"
import { wsService } from "@/lib/websocket"
import { clearAuthAndLogout } from "@/lib/auth"

interface HeaderProps {
  onToggleMobile?: () => void
}

export function Header({ onToggleMobile }: HeaderProps) {
  const [isDark, setIsDark] = useState(true)
  const [isConnected, setIsConnected] = useState(() => wsService.isConnected)

  const user = (() => {
    try {
      return JSON.parse(localStorage.getItem("user") || "null")
    } catch {
      return null
    }
  })()

  useEffect(() => {
    // Check initial theme from localStorage (default to dark)
    const savedTheme = localStorage.getItem("wa_theme") || "dark"
    if (savedTheme === "dark") {
      document.documentElement.classList.add("dark")
      setIsDark(true)
    } else {
      document.documentElement.classList.remove("dark")
      setIsDark(false)
    }

    // Listen to WebSocket events
    setIsConnected(wsService.isConnected)
    wsService.connect()
    const unsubOpen = wsService.on("connection_open", () => setIsConnected(true))
    const unsubClose = wsService.on("connection_close", () => setIsConnected(false))

    return () => {
      unsubOpen()
      unsubClose()
    }
  }, [])

  const toggleTheme = () => {
    if (isDark) {
      document.documentElement.classList.remove("dark")
      localStorage.setItem("wa_theme", "light")
      setIsDark(false)
    } else {
      document.documentElement.classList.add("dark")
      localStorage.setItem("wa_theme", "dark")
      setIsDark(true)
    }
  }

  return (
    <header className="h-14 sm:h-16 border-b border-border/40 bg-card/60 backdrop-blur-md px-3 sm:px-6 flex items-center justify-between select-none shrink-0 z-20">
      {/* Left: Hamburger on Mobile & Status Badge */}
      <div className="flex items-center gap-2 sm:gap-3">
        {onToggleMobile && (
          <button
            onClick={onToggleMobile}
            className="lg:hidden w-10 h-10 rounded-xl bg-muted/40 hover:bg-muted/70 active:scale-95 border border-border/40 flex items-center justify-center text-foreground transition-all cursor-pointer"
            title="Open Navigation Menu"
            aria-label="Open Navigation Menu"
          >
            <Menu className="w-5 h-5" />
          </button>
        )}

        <div
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono transition-colors ${isConnected
              ? "bg-emerald-500/10 text-emerald-500 dark:text-emerald-400 border border-emerald-500/20"
              : "bg-amber-500/10 text-amber-500 dark:text-amber-400 border border-amber-500/20"
            }`}
        >
          {isConnected ? (
            <>
              <Wifi className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Realtime Connected</span>
              <span className="sm:hidden text-[11px]">Online</span>
            </>
          ) : (
            <>
              <WifiOff className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Connecting / Offline</span>
              <span className="sm:hidden text-[11px]">Offline</span>
            </>
          )}
        </div>
      </div>

      {/* Right: Actions, Theme Toggle, and Profile */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Interactive Dark / Light Theme Toggle Button */}
        <button
          onClick={toggleTheme}
          type="button"
          className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg border border-border/40 bg-card/50 hover:bg-muted/60 active:scale-95 flex items-center justify-center text-foreground transition-all cursor-pointer shadow-xs shrink-0"
          title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          aria-label={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
        >
          {isDark ? (
            <Sun className="w-4 h-4 text-amber-400" />
          ) : (
            <Moon className="w-4 h-4 text-emerald-600" />
          )}
        </button>

        {/* User Card */}
        <div className="flex items-center gap-2.5 pl-2 border-l border-border/40">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center font-bold text-primary text-xs">
            {user?.username?.charAt(0)?.toUpperCase() || "U"}
          </div>
          <div className="hidden sm:block text-left">
            <div className="text-xs font-semibold leading-tight text-foreground flex items-center gap-1">
              <span>{user?.username || "Admin"}</span>
              {user?.role === "admin" && (
                <ShieldCheck className="w-3.5 h-3.5 text-sky-500" />
              )}
            </div>
            <div className="text-[10px] text-muted-foreground capitalize font-mono">
              {user?.role || "User"}
            </div>
          </div>
        </div>

        {/* Quick Sign Out Button */}
        <button
          onClick={() => clearAuthAndLogout("/v2/login")}
          type="button"
          className="w-9 h-9 sm:w-8 sm:h-8 rounded-lg border border-border/40 bg-card/50 hover:bg-destructive/10 hover:text-destructive hover:border-destructive/30 active:scale-95 flex items-center justify-center text-muted-foreground transition-all cursor-pointer shadow-xs shrink-0"
          title="Sign Out / Logout"
          aria-label="Sign Out"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  )
}
