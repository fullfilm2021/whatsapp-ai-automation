import React from "react"
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom"
import { Toaster } from "sonner"
import { ModalAlertProvider } from "@/components/ui/modal-alert"
import { DashboardLayout } from "@/components/layout/DashboardLayout"

// Public Auth & Marketing Pages
import { Login } from "@/pages/Login"
import { Register } from "@/pages/Register"
import { Landing } from "@/pages/Landing"
import { Changelog } from "@/pages/Changelog"

// Core Operations & Chat Pages
import { Dashboard } from "@/pages/Dashboard"
import { Banglarbhumi } from "@/pages/Banglarbhumi"
import { Sessions } from "@/pages/Sessions"
import { PrintQueue } from "@/pages/PrintQueue"
import { LiveChat } from "@/pages/LiveChat"
import { Messages } from "@/pages/Messages"
import { Contacts } from "@/pages/Contacts"
import { StatusSaver } from "@/pages/StatusSaver"

// Automation & AI Pages
import { Broadcast } from "@/pages/Broadcast"
import { KnowledgeBase } from "@/pages/KnowledgeBase"
import { ChatMemory } from "@/pages/ChatMemory"
import { AiAnalytics } from "@/pages/AiAnalytics"
import { Reminders } from "@/pages/Reminders"
import { SpecialGreetings } from "@/pages/SpecialGreetings"
import { OfficeAlerts } from "@/pages/OfficeAlerts"
import { AffiliateDeals } from "@/pages/AffiliateDeals"

// Developer & Tools Pages
import { ApiKeys } from "@/pages/ApiKeys"
import { Webhooks } from "@/pages/Webhooks"
import { Templates } from "@/pages/Templates"
import { IgnoredNumbers } from "@/pages/IgnoredNumbers"
import { ApiDocs } from "@/pages/ApiDocs"

// Platform & System Pages
import { Users } from "@/pages/Users"
import { Profile } from "@/pages/Profile"
import { Settings } from "@/pages/Settings"
import { Guide } from "@/pages/Guide"
import { isTokenValid, isUserAdmin } from "@/lib/auth"

// Simple Auth Guard Component
function AuthGuard({ children }: { children: React.ReactNode }) {
  const valid = isTokenValid()
  if (!valid) {
    try {
      localStorage.removeItem("jwt_token")
      localStorage.removeItem("token")
      localStorage.removeItem("user")
    } catch {}
    return <Navigate to="/login" replace />
  }
  return <>{children}</>
}

// Admin-Only Route Guard Component (redirects non-admin users to /dashboard)
function AdminGuard({ children }: { children: React.ReactNode }) {
  if (!isUserAdmin()) {
    return <Navigate to="/dashboard" replace />
  }
  return <>{children}</>
}

// Root route component: authenticated users go to dashboard, visitors see Landing page
function RootRoute() {
  return isTokenValid() ? <Navigate to="/dashboard" replace /> : <Landing />
}

export function App() {
  // Automatically detect if running under /v2 on production or / on localhost
  const basename = window.location.pathname.startsWith("/v2") ? "/v2" : "/"

  return (
    <BrowserRouter basename={basename}>
      <Toaster position="top-right" richColors />
      <ModalAlertProvider />
      <Routes>
        {/* Public Routes */}
        <Route path="/" element={<RootRoute />} />
        <Route path="/landing" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/changelog" element={<Changelog />} />

        {/* Protected Dashboard Shell */}
        <Route
          element={
            <AuthGuard>
              <DashboardLayout />
            </AuthGuard>
          }
        >
          {/* Operations */}
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="sessions" element={<Sessions />} />
          <Route
            path="banglarbhumi"
            element={
              <AdminGuard>
                <Banglarbhumi />
              </AdminGuard>
            }
          />
          <Route path="sync-hub" element={<Navigate to="/dashboard" replace />} />
          <Route
            path="print-queue"
            element={
              <AdminGuard>
                <PrintQueue />
              </AdminGuard>
            }
          />

          {/* Communication */}
          <Route path="whatsapp-web" element={<Navigate to="/live-chat" replace />} />
          <Route path="live-chat" element={<LiveChat />} />
          <Route path="messages" element={<Messages />} />
          <Route path="contacts" element={<Contacts />} />
          <Route path="status-saver" element={<StatusSaver />} />

          {/* Automation & AI */}
          <Route path="broadcast" element={<Broadcast />} />
          <Route path="knowledge-base" element={<KnowledgeBase />} />
          <Route
            path="chat-memory"
            element={
              <AdminGuard>
                <ChatMemory />
              </AdminGuard>
            }
          />
          <Route
            path="ai-analytics"
            element={
              <AdminGuard>
                <AiAnalytics />
              </AdminGuard>
            }
          />
          <Route path="reminders" element={<Reminders />} />
          <Route path="special-greetings" element={<SpecialGreetings />} />
          <Route
            path="office-alerts"
            element={
              <AdminGuard>
                <OfficeAlerts />
              </AdminGuard>
            }
          />
          <Route
            path="affiliate"
            element={
              <AdminGuard>
                <AffiliateDeals />
              </AdminGuard>
            }
          />

          {/* Developer & Tools */}
          <Route path="apikeys" element={<ApiKeys />} />
          <Route path="webhooks" element={<Webhooks />} />
          <Route path="templates" element={<Templates />} />
          <Route path="ignored-numbers" element={<IgnoredNumbers />} />
          <Route path="api-docs" element={<ApiDocs />} />

          {/* Platform & System */}
          <Route
            path="users"
            element={
              <AdminGuard>
                <Users />
              </AdminGuard>
            }
          />
          <Route
            path="settings"
            element={
              <AdminGuard>
                <Settings />
              </AdminGuard>
            }
          />
          <Route path="profile" element={<Profile />} />
          <Route path="guide" element={<Guide />} />
          <Route path="changelog" element={<Changelog />} />

          {/* Catch-all Fallback */}
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}

export default App
