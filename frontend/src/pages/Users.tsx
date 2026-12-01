import { useState, useEffect } from "react"
import {
  Users as UsersIcon,
  Crown,
  Gift,
  Search,
  Key,
  Ban,
  CheckCircle2,
  Trash2,
  RefreshCw,
  Clock,
  ShieldCheck,
  Globe,
  Filter,
  X,
  Lock,
  Calendar,
  AlertCircle
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { modalConfirm, modalAlert } from "@/components/ui/modal-alert"

interface UserItem {
  id: number
  username: string
  email?: string
  phone?: string
  phone_number?: string
  display_phone?: string
  country?: string
  country_code?: string
  role: "admin" | "user"
  status: "active" | "suspended"
  subscription_plan?: "trial" | "pro" | "free" | "expired"
  sub_status?: string
  days_left?: number
  expires_at?: string | null
  plan_tier?: "trial" | "pro" | "free" | "expired"
  subscription_status?: string
  trial_ends_at?: string
  subscription_ends_at?: string
  plan_expires_at?: string
  created_at: string
  session_count?: number
  total_sessions?: number
  connected_sessions?: number
}

interface UserKPI {
  total?: number
  pro_active_count?: number
  trial_active_count?: number
  in_count?: number
  bd_count?: number
}

export function Users() {
  const [users, setUsers] = useState<UserItem[]>([])
  const [kpi, setKpi] = useState<UserKPI>({})
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [countryFilter, setCountryFilter] = useState("")
  const [planFilter, setPlanFilter] = useState("")

  // Subscription Modal
  const [subModalUser, setSubModalUser] = useState<UserItem | null>(null)
  const [subPlan, setSubPlan] = useState("pro")
  const [subDays, setSubDays] = useState(30)
  const [subCustomDate, setSubCustomDate] = useState("")
  const [subUpdating, setSubUpdating] = useState(false)

  // Password Modal
  const [pwdModalUser, setPwdModalUser] = useState<UserItem | null>(null)
  const [newPassword, setNewPassword] = useState("")
  const [pwdUpdating, setPwdUpdating] = useState(false)

  // Feedback
  const [feedback, setFeedback] = useState<string | null>(null)

  // Renewal Requests (UPI / PayPal)
  const [renewalRequests, setRenewalRequests] = useState<any[]>([])
  const [processingReqId, setProcessingReqId] = useState<number | null>(null)
  const [customDaysByReqId, setCustomDaysByReqId] = useState<Record<number, number>>({})

  const loadRenewalRequests = async () => {
    try {
      const res = await api.get("/payment/admin/requests")
      const list = res.data?.data || res.data || []
      setRenewalRequests(Array.isArray(list) ? list : [])
    } catch {}
  }

  const handleReviewRenewal = async (reqId: number, action: "approve" | "reject") => {
    const days = Math.max(1, Math.min(3650, Number(customDaysByReqId[reqId]) || 30))
    setProcessingReqId(reqId)
    try {
      await api.post(`/payment/admin/requests/${reqId}/${action}`, { days })
      setFeedback(`Renewal request #${reqId} ${action === "approve" ? `approved (+${days}d Pro)` : "rejected"}!`)
      setTimeout(() => setFeedback(null), 3500)
      loadRenewalRequests()
      loadUsers()
    } catch (err: any) {
      modalAlert({ title: "Action Failed", message: err.message || "Failed to process request", type: "danger" })
    } finally {
      setProcessingReqId(null)
    }
  }

  const loadUsers = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      params.append("limit", "100")
      if (search.trim()) params.append("search", search.trim())
      if (countryFilter) params.append("country", countryFilter)
      if (planFilter) params.append("plan", planFilter)

      const res = await api.get(`/users?${params.toString()}`)
      setUsers(res.data?.users || res.data?.data || res.data || [])
      setKpi(res.data?.kpi || {})
    } catch (e) {
      console.warn("Failed to load users", e)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadUsers()
    loadRenewalRequests()
  }, [countryFilter, planFilter])

  // Search debounce
  useEffect(() => {
    const handler = setTimeout(() => {
      loadUsers()
    }, 350)
    return () => clearTimeout(handler)
  }, [search])

  // Update Subscription
  const handleUpdateSubscription = async (e?: React.FormEvent, customDays?: number, customPlan?: string) => {
    if (e) e.preventDefault()
    if (!subModalUser) return

    const plan = customPlan || subPlan
    const days = customDays !== undefined ? customDays : subDays

    setSubUpdating(true)
    try {
      const payload: any = {
        plan,
        days: (plan === "expired" || plan === "free") ? 0 : days,
      }
      if (subCustomDate && !customPlan && plan !== "expired" && plan !== "free") {
        payload.customEndDate = subCustomDate
      }

      await api.put(`/users/${subModalUser.id}/subscription`, payload)
      setSubModalUser(null)
      setSubCustomDate("")
      const desc = plan === "expired"
        ? "MARKED EXPIRED"
        : plan === "free"
        ? "LIFETIME FREE"
        : subCustomDate
        ? `UNTIL ${subCustomDate} (${plan.toUpperCase()})`
        : `+${days} DAYS ${plan.toUpperCase()}`
      setFeedback(`Subscription updated (${desc}) for ${subModalUser.username}!`)
      setTimeout(() => setFeedback(null), 3500)
      loadUsers()
    } catch (err: any) {
      modalAlert({
        title: "Subscription Error",
        message: err.message || "Failed to update subscription",
        type: "danger",
      })
    } finally {
      setSubUpdating(false)
    }
  }

  // Toggle Status (Active vs Suspended)
  const handleToggleStatus = async (user: UserItem) => {
    const nextStatus = user.status === "active" ? "suspended" : "active"
    try {
      await api.patch(`/users/${user.id}/status`, { status: nextStatus })
      setFeedback(`User ${user.username} is now ${nextStatus.toUpperCase()}.`)
      setTimeout(() => setFeedback(null), 3000)
      loadUsers()
    } catch (err: any) {
      modalAlert({
        title: "Status Update Error",
        message: err.message || "Failed to update status",
        type: "danger",
      })
    }
  }

  // Toggle Role (Admin vs User)
  const handleToggleRole = async (user: UserItem) => {
    const nextRole = user.role === "admin" ? "user" : "admin"
    const confirmed = await modalConfirm({
      title: "Change User Role",
      message: `Are you sure you want to change ${user.username}'s role to ${nextRole.toUpperCase()}?`,
      type: "warning",
      confirmText: "Change Role",
    })
    if (!confirmed) return

    try {
      await api.patch(`/users/${user.id}/role`, { role: nextRole })
      setFeedback(`Role for ${user.username} updated to ${nextRole.toUpperCase()}.`)
      setTimeout(() => setFeedback(null), 3000)
      loadUsers()
    } catch (err: any) {
      modalAlert({
        title: "Update Failed",
        message: err.message || "Failed to change role",
        type: "danger",
      })
    }
  }

  // Reset Password
  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pwdModalUser || !newPassword.trim()) return

    setPwdUpdating(true)
    try {
      await api.put(`/users/${pwdModalUser.id}/password`, {
        newPassword: newPassword.trim(),
      })
      setPwdModalUser(null)
      setNewPassword("")
      setFeedback(`Password updated successfully for ${pwdModalUser.username}!`)
      setTimeout(() => setFeedback(null), 3500)
    } catch (err: any) {
      modalAlert({
        title: "Password Reset Failed",
        message: err.message || "Failed to reset password",
        type: "danger",
      })
    } finally {
      setPwdUpdating(false)
    }
  }

  // Delete User
  const handleDeleteUser = async (user: UserItem) => {
    const confirmed = await modalConfirm({
      title: "Delete User",
      message: `DANGER: Are you sure you want to permanently delete user "${user.username}" and all their sessions? This action cannot be undone.`,
      type: "danger",
      confirmText: "Permanently Delete",
    })
    if (!confirmed) return

    try {
      await api.delete(`/users/${user.id}`)
      setFeedback(`User ${user.username} has been removed.`)
      setTimeout(() => setFeedback(null), 3000)
      loadUsers()
    } catch (err: any) {
      modalAlert({
        title: "Deletion Failed",
        message: err.message || "Failed to delete user",
        type: "danger",
      })
    }
  }

  return (
    <div className="space-y-6 pb-12 animate-in fade-in-50 duration-200">
      {/* Top Banner Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-5">
        <div className="flex items-center gap-3">
          <div className="p-3 rounded-2xl bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 shadow-sm">
            <UsersIcon className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl md:text-2xl font-black tracking-tight text-foreground font-heading">
              User & Subscription Management
            </h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              Customer accounts, 7-day free trials, ₹299 INR (UPI) / 399 BDT renewals & role permissions.
            </p>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={loadUsers}
          disabled={loading}
          className="gap-1.5 text-xs h-9 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh</span>
        </Button>
      </div>

      {/* Global Feedback Banner */}
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs flex items-center gap-2 font-semibold">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 md:gap-4">
        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Total Users
            </span>
            <span className="text-2xl font-black text-foreground font-heading mt-1 block">
              {kpi.total || users.length}
            </span>
            <span className="text-[10px] text-muted-foreground">Registered accounts</span>
          </div>
          <div className="p-3 rounded-xl bg-indigo-500/10 text-indigo-400">
            <UsersIcon className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              Active Pro (Paid)
            </span>
            <span className="text-2xl font-black text-emerald-500 font-heading mt-1 block">
              {kpi.pro_active_count || users.filter((u) => u.plan_tier === "pro").length}
            </span>
            <span className="text-[10px] text-muted-foreground">₹299 / 399 BDT plans</span>
          </div>
          <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-500">
            <Crown className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              7-Day Free Trials
            </span>
            <span className="text-2xl font-black text-sky-400 font-heading mt-1 block">
              {kpi.trial_active_count || users.filter((u) => u.plan_tier === "trial").length}
            </span>
            <span className="text-[10px] text-muted-foreground">Active trial licenses</span>
          </div>
          <div className="p-3 rounded-xl bg-sky-500/10 text-sky-400">
            <Gift className="w-5 h-5" />
          </div>
        </div>

        <div className="p-4 rounded-xl bg-card border border-border/60 shadow-sm flex items-center justify-between">
          <div>
            <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider block">
              India / Bangladesh
            </span>
            <span className="text-xl font-black text-amber-400 font-heading mt-1 block">
              IN: {kpi.in_count || 0} / BD: {kpi.bd_count || 0}
            </span>
            <span className="text-[10px] text-muted-foreground">Cross-border customer base</span>
          </div>
          <div className="p-3 rounded-xl bg-amber-500/10 text-amber-400">
            <Globe className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <Card className="border-border/60 shadow-sm">
        <CardContent className="p-3 sm:p-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
            {/* Search Input (6 cols) */}
            <div className="sm:col-span-6 relative">
              <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
              <Input
                placeholder="Search username, phone, or email..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-9 h-10 text-xs bg-background/60"
              />
            </div>

            {/* Country Filter (3 cols) */}
            <div className="sm:col-span-3">
              <select
                value={countryFilter}
                onChange={(e) => setCountryFilter(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="">All Countries (IN & BD)</option>
                <option value="IN">India (+91 / ₹ INR)</option>
                <option value="BD">Bangladesh (+880 / BDT)</option>
              </select>
            </div>

            {/* Plan Filter (3 cols) */}
            <div className="sm:col-span-3">
              <select
                value={planFilter}
                onChange={(e) => setPlanFilter(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-background border border-border/60 text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-indigo-500"
              >
                <option value="">All Subscription Plans</option>
                <option value="pro">Pro Plan Active (₹299 / 399 BDT)</option>
                <option value="trial">7-Day Free Trial</option>
                <option value="expired">Expired License</option>
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Users Table Card */}
      <Card className="border-border/60 shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-muted/40 border-b border-border/50 text-[10px] font-mono text-muted-foreground uppercase">
                <th className="py-3 px-4">User</th>
                <th className="py-3 px-4">Country & Phone</th>
                <th className="py-3 px-4">Subscription Plan</th>
                <th className="py-3 px-4">Sessions</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Registered</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/20">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-indigo-400" />
                    <span>Loading registered users...</span>
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <span>No users found matching search criteria.</span>
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isAdmin = u.role === "admin"
                  const subStatus = u.sub_status || ""
                  const planName = u.subscription_plan || u.plan_tier || ""
                  const isPro =
                    subStatus === "pro_active" ||
                    (planName === "pro" && subStatus !== "pro_expired") ||
                    u.subscription_status === "pro"
                  const isTrial =
                    subStatus === "trial_active" ||
                    (planName === "trial" && subStatus !== "trial_expired")
                  const isActive = u.status === "active"
                  const countryCode = u.country || u.country_code || "IN"
                  const displayPhone = u.display_phone || u.phone_number || u.phone || "--"
                  const expiresAt = u.expires_at || u.subscription_ends_at || u.trial_ends_at || u.plan_expires_at
                  const sessionCount = u.total_sessions ?? u.session_count ?? 0

                  return (
                    <tr key={u.id} className="hover:bg-muted/30 transition-colors">
                      {/* User Avatar & Info */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-9 h-9 rounded-full font-bold flex items-center justify-center text-xs text-white shrink-0 ${
                              isAdmin
                                ? "bg-gradient-to-br from-amber-500 to-amber-700 shadow-[0_0_8px_rgba(245,158,11,0.4)]"
                                : "bg-gradient-to-br from-indigo-500 to-blue-700 shadow-[0_0_8px_rgba(99,102,241,0.3)]"
                            }`}
                          >
                            {u.username.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <span className="font-bold text-foreground block">{u.username}</span>
                            <span className="text-[10px] text-muted-foreground">
                              {isAdmin ? (
                                <Badge variant="outline" className="text-[9px] py-0 px-1 border-amber-400/40 text-amber-400 font-mono">
                                  Admin
                                </Badge>
                              ) : (
                                "User"
                              )}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Country & Phone */}
                      <td className="py-3 px-4 font-mono text-[11px]">
                        <div className="flex items-center gap-1.5 font-semibold text-foreground">
                          <span className="px-1.5 py-0.5 rounded bg-muted text-[10px]">
                            {String(displayPhone).startsWith("+")
                              ? countryCode === "BD" ? "BD" : "IN"
                              : countryCode === "BD" ? "+880 (BD)" : "+91 (IN)"}
                          </span>
                          <span>{displayPhone}</span>
                        </div>
                        {u.email && (
                          <span className="text-[10px] text-muted-foreground font-sans block truncate max-w-[160px]">
                            {u.email}
                          </span>
                        )}
                      </td>

                      {/* Subscription Plan */}
                      <td className="py-3 px-4">
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-bold ${
                            isAdmin
                              ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                              : isPro
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                              : isTrial
                              ? "bg-sky-500/10 text-sky-400 border-sky-500/30"
                              : "bg-destructive/10 text-destructive border-destructive/30"
                          }`}
                        >
                          {isAdmin ? "Unlimited (Admin)" : isPro ? "Pro Plan Active" : isTrial ? "7-Day Trial" : "Expired"}
                        </Badge>
                        {!isAdmin && expiresAt && (
                          <span className="text-[10px] text-muted-foreground block font-mono mt-0.5">
                            Expires: {new Date(expiresAt).toLocaleDateString()}
                            {typeof u.days_left === "number" && u.days_left > 0 && u.days_left < 999 ? ` (${u.days_left}d left)` : ""}
                          </span>
                        )}
                      </td>

                      {/* Sessions */}
                      <td className="py-3 px-4 font-mono font-bold text-foreground">
                        {sessionCount}
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4">
                        <button
                          onClick={() => handleToggleStatus(u)}
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border cursor-pointer transition-all ${
                            isActive
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20"
                              : "bg-destructive/10 text-destructive border-destructive/30 hover:bg-destructive/20"
                          }`}
                        >
                          {isActive ? "Active" : "Suspended"}
                        </button>
                      </td>

                      {/* Registered */}
                      <td className="py-3 px-4 font-mono text-[10px] text-muted-foreground">
                        {new Date(u.created_at).toLocaleDateString()}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setSubModalUser(u)
                              setSubDays(30)
                              setSubPlan(u.subscription_plan === "trial" ? "trial" : u.subscription_plan === "free" ? "free" : u.subscription_plan === "expired" ? "expired" : "pro")
                              setSubCustomDate("")
                            }}
                            className="h-7 text-xs px-2 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                            title="Manage Plan"
                          >
                            <Crown className="w-3.5 h-3.5" />
                          </Button>

                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setPwdModalUser(u)
                              setNewPassword("")
                            }}
                            className="h-7 text-xs px-2 text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                            title="Reset Password"
                          >
                            <Key className="w-3.5 h-3.5" />
                          </Button>

                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleToggleRole(u)}
                            className="h-7 text-xs px-2 text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                            title="Toggle Admin Role"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                          </Button>

                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDeleteUser(u)}
                            className="h-7 text-xs px-2 text-destructive hover:bg-destructive/10 cursor-pointer"
                            title="Delete User"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Renewal Requests (UPI / PayPal) */}
      <Card className="border-border/60 shadow-md overflow-hidden">
        <div className="p-4 border-b border-border/40 bg-muted/20 flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-sm text-foreground">
            <Crown className="w-4 h-4 text-emerald-400" />
            <span>Subscription Renewal Requests (UPI / PayPal)</span>
          </div>
          <Badge variant="outline" className="font-mono text-[10px]">
            {renewalRequests.filter((r) => r.status === "pending").length} Pending
          </Badge>
        </div>
        <div className="p-4">
          {renewalRequests.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-4">No renewal requests found.</p>
          ) : (
            <div className="space-y-2.5">
              {renewalRequests.map((r) => (
                <div key={r.id} className="p-3 rounded-xl border border-border/50 bg-muted/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5 text-xs">
                    <div className="font-bold text-foreground flex items-center gap-2 flex-wrap">
                      <span>{r.username}</span>
                      <Badge variant="outline" className="text-[10px] uppercase font-mono">{r.payment_method}</Badge>
                      <span className="text-emerald-400 font-mono">{r.amount} {r.currency}</span>
                      <Badge
                        variant="outline"
                        className={`text-[10px] ${
                          r.status === "approved"
                            ? "text-emerald-400 border-emerald-500/30"
                            : r.status === "rejected"
                            ? "text-destructive border-destructive/30"
                            : "text-amber-400 border-amber-500/30"
                        }`}
                      >
                        {r.status}
                      </Badge>
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      TXN: {r.transaction_id} • {new Date(r.created_at).toLocaleString()}
                      {r.screenshot_path && (
                        <>
                          {" • "}
                          <a href={r.screenshot_path} target="_blank" rel="noreferrer" className="text-sky-400 underline">
                            View Screenshot
                          </a>
                        </>
                      )}
                    </div>
                    {r.note && <div className="text-[11px] text-muted-foreground">Note: {r.note}</div>}
                  </div>
                  {r.status === "pending" && (
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      <div className="flex items-center gap-1 bg-background/60 border border-border/50 rounded-md px-2 h-7">
                        <span className="text-[10px] font-mono text-muted-foreground">Days:</span>
                        <input
                          type="number"
                          min={1}
                          max={3650}
                          value={customDaysByReqId[r.id] ?? 30}
                          onChange={(e) =>
                            setCustomDaysByReqId((prev) => ({
                              ...prev,
                              [r.id]: Math.max(1, parseInt(e.target.value || "30", 10) || 30),
                            }))
                          }
                          className="w-12 bg-transparent text-xs font-mono text-foreground focus:outline-none"
                        />
                      </div>
                      <Button
                        size="sm"
                        disabled={processingReqId === r.id}
                        onClick={() => handleReviewRenewal(r.id, "approve")}
                        className="h-7 text-xs bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                      >
                        Approve (+{customDaysByReqId[r.id] ?? 30}d Pro)
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={processingReqId === r.id}
                        onClick={() => handleReviewRenewal(r.id, "reject")}
                        className="h-7 text-xs text-destructive border-destructive/30 hover:bg-destructive/10 cursor-pointer"
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* SUBSCRIPTION MODAL */}
      {subModalUser && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-md rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Crown className="w-4 h-4 text-emerald-500" />
                <span>Manage Subscription: {subModalUser.username}</span>
              </div>
              <button onClick={() => setSubModalUser(null)} className="text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Current Status Card */}
              <div className="p-3 rounded-xl bg-muted/40 border border-border/50 flex items-center justify-between">
                <div>
                  <span className="text-[10px] text-muted-foreground block uppercase font-mono">Current Plan</span>
                  <span className="font-bold text-foreground">
                    {subModalUser.subscription_plan === "pro"
                      ? "Pro Plan Active"
                      : subModalUser.subscription_plan === "trial"
                      ? "7-Day Free Trial"
                      : subModalUser.subscription_plan === "free"
                      ? "Lifetime Free"
                      : "Expired"}
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-muted-foreground block uppercase font-mono">Valid Until</span>
                  <span className="font-mono text-foreground font-semibold text-[11px]">
                    {subModalUser.subscription_plan === "free"
                      ? "Unlimited (No Expiry)"
                      : (subModalUser.subscription_plan === "pro" ? subModalUser.subscription_ends_at : subModalUser.trial_ends_at)
                      ? new Date((subModalUser.subscription_plan === "pro" ? subModalUser.subscription_ends_at : subModalUser.trial_ends_at)!).toLocaleDateString()
                      : subModalUser.expires_at
                      ? new Date(subModalUser.expires_at).toLocaleDateString()
                      : "Expired"}
                  </span>
                </div>
              </div>

              <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                Quick 1-Click Renewals:
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={subUpdating}
                  onClick={() => handleUpdateSubscription(undefined, 30, "pro")}
                  className="p-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 font-bold text-center cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Crown className="w-4 h-4 mx-auto mb-1" />
                  <span>30 Days Pro</span>
                  <span className="block text-[10px] font-normal text-muted-foreground">₹299 INR / 399 BDT</span>
                </button>

                <button
                  type="button"
                  disabled={subUpdating}
                  onClick={() => handleUpdateSubscription(undefined, 365, "pro")}
                  className="p-3 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 font-bold text-center cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Crown className="w-4 h-4 mx-auto mb-1" />
                  <span>365 Days Annual</span>
                  <span className="block text-[10px] font-normal text-muted-foreground">₹2999 INR / 3999 BDT</span>
                </button>

                <button
                  type="button"
                  disabled={subUpdating}
                  onClick={() => handleUpdateSubscription(undefined, 7, "trial")}
                  className="p-3 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 font-bold text-center cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Gift className="w-4 h-4 mx-auto mb-1" />
                  <span>+7 Days Trial</span>
                  <span className="block text-[10px] font-normal text-muted-foreground">Free Extension</span>
                </button>

                <button
                  type="button"
                  disabled={subUpdating}
                  onClick={() => handleUpdateSubscription(undefined, 0, "expired")}
                  className="p-3 rounded-xl border border-destructive/40 bg-destructive/10 hover:bg-destructive/20 text-destructive font-bold text-center cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Ban className="w-4 h-4 mx-auto mb-1" />
                  <span>Mark Expired</span>
                  <span className="block text-[10px] font-normal text-muted-foreground">Revoke Pro Access</span>
                </button>
              </div>

              <div className="pt-2 border-t border-border/40 space-y-3">
                <span className="text-[10px] uppercase font-bold text-muted-foreground block">
                  Custom Days & Plan:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-foreground block mb-1">Plan Tier</label>
                    <select
                      value={subPlan}
                      onChange={(e) => setSubPlan(e.target.value)}
                      className="w-full h-9 px-2 rounded-xl bg-background border border-border/60 text-xs font-semibold"
                    >
                      <option value="pro">Pro Plan</option>
                      <option value="trial">Free Trial</option>
                      <option value="free">Lifetime Free</option>
                      <option value="expired">Mark Expired</option>
                    </select>
                  </div>

                  {subPlan !== "expired" && subPlan !== "free" ? (
                    <div>
                      <label className="font-semibold text-foreground block mb-1">Days to Add</label>
                      <Input
                        type="number"
                        min="1"
                        max="3650"
                        value={subDays}
                        onChange={(e) => {
                          setSubDays(Math.max(1, parseInt(e.target.value) || 1))
                          setSubCustomDate("")
                        }}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  ) : (
                    <div className="flex items-center text-muted-foreground text-[11px] p-2 bg-muted/20 rounded-xl">
                      {subPlan === "expired" ? "Revokes active Pro/Trial status immediately." : "Grants lifetime access without expiration."}
                    </div>
                  )}
                </div>

                {subPlan !== "expired" && subPlan !== "free" && (
                  <div>
                    <label className="font-semibold text-foreground block mb-1">Or Exact Expiration Date (Optional)</label>
                    <Input
                      type="date"
                      value={subCustomDate}
                      onChange={(e) => setSubCustomDate(e.target.value)}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                )}

                <Button
                  onClick={(e) => handleUpdateSubscription(e)}
                  disabled={subUpdating}
                  className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  {subUpdating ? "Updating..." : "Save Custom Plan"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PASSWORD RESET MODAL */}
      {pwdModalUser && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border/80 w-full max-w-sm rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="p-4 border-b border-border/50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm text-foreground">
                <Lock className="w-4 h-4 text-sky-400" />
                <span>Reset Password: {pwdModalUser.username}</span>
              </div>
              <button onClick={() => setPwdModalUser(null)} className="text-muted-foreground hover:text-foreground">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleResetPassword} className="p-5 space-y-4 text-xs">
              <div className="space-y-1.5">
                <label className="font-semibold text-foreground">New Secure Password</label>
                <Input
                  type="password"
                  placeholder="Enter new password..."
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="h-9 text-xs"
                  required
                />
              </div>

              <Button
                type="submit"
                disabled={pwdUpdating || !newPassword.trim()}
                className="w-full h-10 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                {pwdUpdating ? "Resetting..." : "Update Password"}
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
