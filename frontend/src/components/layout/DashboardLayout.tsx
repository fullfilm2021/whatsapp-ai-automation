import { useState } from "react"
import { Outlet, useLocation } from "react-router-dom"
import { Sidebar } from "./Sidebar"
import { Header } from "./Header"

export function DashboardLayout() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()
  const isLiveChat = location.pathname.includes("/live-chat")

  return (
    <div className="flex h-screen h-[100dvh] w-full overflow-hidden bg-background text-foreground">
      {/* Desktop Sidebar */}
      <div className="hidden lg:flex shrink-0">
        <Sidebar />
      </div>

      {/* Mobile Off-Canvas Drawer with Backdrop */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          {/* Backdrop overlay */}
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileOpen(false)}
          />

          {/* Slide-over Drawer */}
          <div className="relative z-10 w-72 h-full shadow-2xl flex flex-col bg-background animate-in slide-in-from-left duration-200">
            <Sidebar onCloseMobile={() => setMobileOpen(false)} />
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col h-full overflow-hidden">
        <Header onToggleMobile={() => setMobileOpen((prev) => !prev)} />
        <main
          className={`flex-1 min-w-0 min-h-0 flex flex-col ${
            isLiveChat ? "overflow-hidden p-0 sm:p-2 md:p-4 lg:p-6" : "overflow-y-auto overflow-x-hidden p-3 sm:p-4 md:p-6"
          }`}
        >
          <div
            className={
              isLiveChat
                ? "h-full w-full max-w-7xl mx-auto flex flex-col flex-1 min-h-0 overflow-hidden"
                : "w-full max-w-7xl mx-auto space-y-4 sm:space-y-6 min-w-0"
            }
          >
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}

