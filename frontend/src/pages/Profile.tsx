import { useState, useEffect } from "react"
import {
  UserCircle,
  Key,
  Lock,
  CreditCard,
  CheckCircle2,
  Clock,
  XCircle,
  Upload,
  Save,
  Sparkles,
  ShieldCheck,
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"

interface RenewalRequest {
  id: number
  payment_method: "upi" | "paypal"
  amount: string
  currency: string
  transaction_id: string
  screenshot_path?: string | null
  note?: string | null
  status: "pending" | "approved" | "rejected"
  admin_note?: string | null
  created_at: string
}

export function Profile() {
  const [loading, setLoading] = useState(true)
  const [username, setUsername] = useState("")
  const [email, setEmail] = useState("")
  const [role, setRole] = useState("user")
  const [country, setCountry] = useState("IN")
  const [phoneNumber, setPhoneNumber] = useState("")
  const [geminiApiKey, setGeminiApiKey] = useState("")
  const [subscriptionPlan, setSubscriptionPlan] = useState("trial")
  const [expiresAt, setExpiresAt] = useState<string | null>(null)
  const [savingProfile, setSavingProfile] = useState(false)

  // Password Change
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [savingPwd, setSavingPwd] = useState(false)

  // Renewal Request (UPI / PayPal)
  const [paymentMethod, setPaymentMethod] = useState<"upi" | "paypal">("upi")
  const [transactionId, setTransactionId] = useState("")
  const [amount, setAmount] = useState("299")
  const [paymentNote, setPaymentNote] = useState("")
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null)
  const [submittingPayment, setSubmittingPayment] = useState(false)
  const [myRequests, setMyRequests] = useState<RenewalRequest[]>([])

  const loadProfileAndRequests = async () => {
    setLoading(true)
    try {
      const [profRes, reqRes] = await Promise.all([
        api.get("/auth/profile"),
        api.get("/payment/my-requests").catch(() => ({ data: [] })),
      ])
      const u = profRes.data?.data || profRes.data || {}
      setUsername(u.username || "")
      setEmail(u.email || "")
      setRole(u.role || "user")
      setCountry(u.country || "IN")
      setPhoneNumber(u.phone_number || "")
      setGeminiApiKey(u.gemini_api_key || "")
      setSubscriptionPlan(u.subscription_plan || "trial")
      setExpiresAt(u.subscription_ends_at || u.trial_ends_at || null)
      if ((u.country || "IN") === "BD") {
        setAmount("399")
      }
      const reqList = reqRes.data?.data || reqRes.data || []
      setMyRequests(Array.isArray(reqList) ? reqList : [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load profile")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadProfileAndRequests()
  }, [])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingProfile(true)
    try {
      const res = await api.put("/auth/profile", {
        phoneNumber: phoneNumber.trim() || null,
        country,
        geminiApiKey: geminiApiKey.trim() || null,
      })
      const updated = res.data?.data || res.data
      if (updated) {
        try {
          const stored = JSON.parse(localStorage.getItem("user") || "{}")
          localStorage.setItem("user", JSON.stringify({ ...stored, ...updated }))
        } catch {}
      }
      toast.success("Profile & Gemini API Key updated!")
    } catch (err: any) {
      toast.error(err.message || "Failed to update profile")
    } finally {
      setSavingProfile(false)
    }
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match!")
      return
    }
    if (newPassword.length < 6) {
      toast.error("Password must be at least 6 characters.")
      return
    }
    setSavingPwd(true)
    try {
      await api.put("/auth/change-password", { currentPassword, newPassword })
      toast.success("Password changed successfully!")
      setCurrentPassword("")
      setNewPassword("")
      setConfirmPassword("")
    } catch (err: any) {
      toast.error(err.message || "Failed to change password")
    } finally {
      setSavingPwd(false)
    }
  }

  const handleSubmitRenewal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!transactionId.trim()) {
      toast.error("Please enter your Transaction / UTR ID")
      return
    }
    setSubmittingPayment(true)
    try {
      const formData = new FormData()
      formData.append("paymentMethod", paymentMethod)
      formData.append("transactionId", transactionId.trim())
      formData.append("amount", amount.trim() || (paymentMethod === "paypal" ? "5" : "299"))
      formData.append("currency", paymentMethod === "paypal" ? "USD" : country === "BD" ? "BDT" : "INR")
      if (paymentNote.trim()) formData.append("note", paymentNote.trim())
      if (screenshotFile) formData.append("screenshot", screenshotFile)

      await api.postForm("/payment/request", formData)
      toast.success("Renewal request submitted! Admin will approve shortly.")
      setTransactionId("")
      setPaymentNote("")
      setScreenshotFile(null)
      loadProfileAndRequests()
    } catch (err: any) {
      toast.error(err.message || "Failed to submit renewal request")
    } finally {
      setSubmittingPayment(false)
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/50 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
            <UserCircle className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-foreground">My Profile, Security & Subscription</h1>
            <p className="text-xs text-muted-foreground">
              Manage your phone number, Gemini API key, password & Pro plan renewal requests.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs px-2.5 py-1 border-primary/40 text-primary">
            {role === "admin" ? "Unlimited (Admin)" : `${subscriptionPlan.toUpperCase()} PLAN`}
          </Badge>
          {role !== "admin" && expiresAt && (
            <span className="text-xs font-mono text-muted-foreground">
              Expires: {new Date(expiresAt).toLocaleDateString()}
            </span>
          )}
        </div>
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-muted-foreground">Loading your profile...</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 1. Profile & Default Gemini API Key */}
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-3.5 px-5 border-b border-border/40 bg-muted/20">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" />
                Account Details & Gemini API Key
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5">
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-muted-foreground">Username</label>
                    <Input value={username} disabled className="h-9 text-xs bg-muted/40" />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-muted-foreground">Email</label>
                    <Input value={email} disabled className="h-9 text-xs bg-muted/40" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-muted-foreground">Country</label>
                    <select
                      value={country}
                      onChange={(e) => {
                        setCountry(e.target.value)
                        if (paymentMethod === "upi") {
                          setAmount(e.target.value === "BD" ? "399" : "299")
                        }
                      }}
                      className="w-full h-9 px-2.5 text-xs rounded-md border border-input bg-background"
                    >
                      <option value="IN">India (+91 / INR)</option>
                      <option value="BD">Bangladesh (+880 / BDT)</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-muted-foreground">WhatsApp Phone</label>
                    <Input
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      placeholder="e.g. 919876543210"
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-mono text-muted-foreground flex items-center gap-1.5">
                    <Key className="w-3.5 h-3.5 text-amber-400" />
                    Default Personal Gemini API Key(s)
                  </label>
                  <textarea
                    rows={2}
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    placeholder="AIzaSy... (comma or newline separated for round-robin)"
                    className="w-full rounded-md border border-input bg-background p-2.5 text-xs font-mono focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Used by your WhatsApp AI sessions and Knowledge Base unless overridden per session.
                  </p>
                </div>

                <Button type="submit" disabled={savingProfile} className="w-full gap-2 text-xs font-bold">
                  <Save className="w-4 h-4" />
                  {savingProfile ? "Saving..." : "Save Profile & API Key"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* 2. Change Password */}
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-3.5 px-5 border-b border-border/40 bg-muted/20">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Lock className="w-4 h-4 text-sky-400" />
                Change Password
              </CardTitle>
            </CardHeader>
            <CardContent className="p-5">
              <form onSubmit={handleChangePassword} className="space-y-4">
                <div className="space-y-1">
                  <label className="text-[11px] font-mono text-muted-foreground">Current Password</label>
                  <Input
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-mono text-muted-foreground">New Password (min 6 chars)</label>
                  <Input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-mono text-muted-foreground">Confirm New Password</label>
                  <Input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>

                <Button type="submit" variant="outline" disabled={savingPwd} className="w-full gap-2 text-xs font-bold">
                  <ShieldCheck className="w-4 h-4" />
                  {savingPwd ? "Updating..." : "Update Password"}
                </Button>
              </form>
            </CardContent>
          </Card>

          {/* 3. Subscription Renewal Request (UPI / PayPal) */}
          {role !== "admin" && (
            <Card className="border-border/60 shadow-sm lg:col-span-2">
              <CardHeader className="py-3.5 px-5 border-b border-border/40 bg-muted/20">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-emerald-400" />
                  Renew Pro Plan (Starting ₹299 INR / ৳399 BDT / $5 USD)
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={handleSubmitRenewal} className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod("upi")
                        setAmount(country === "BD" ? "399" : "299")
                      }}
                      className={`p-2.5 rounded-lg border text-xs font-bold cursor-pointer transition-all ${
                        paymentMethod === "upi"
                          ? "bg-emerald-500/15 border-emerald-500/50 text-emerald-400"
                          : "bg-muted/20 border-border/50 text-muted-foreground"
                      }`}
                    >
                      UPI / Mobile Pay (₹299 / ৳399)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod("paypal")
                        setAmount("5")
                      }}
                      className={`p-2.5 rounded-lg border text-xs font-bold cursor-pointer transition-all ${
                        paymentMethod === "paypal"
                          ? "bg-sky-500/15 border-sky-500/50 text-sky-400"
                          : "bg-muted/20 border-border/50 text-muted-foreground"
                      }`}
                    >
                      PayPal ($5 USD)
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: "1 Month (30d)", inr: "299", bdt: "399", usd: "5" },
                      { label: "3 Months (90d)", inr: "799", bdt: "1099", usd: "14" },
                      { label: "1 Year (365d)", inr: "2999", bdt: "3999", usd: "49" },
                    ].map((tier) => {
                      const tierAmt = paymentMethod === "paypal" ? tier.usd : country === "BD" ? tier.bdt : tier.inr
                      const isSelected = amount === tierAmt
                      return (
                        <button
                          key={tier.label}
                          type="button"
                          onClick={() => setAmount(tierAmt)}
                          className={`p-2 rounded-lg border text-[11px] font-semibold cursor-pointer transition-all text-center ${
                            isSelected
                              ? "bg-primary/15 border-primary/50 text-primary"
                              : "bg-muted/10 border-border/40 text-muted-foreground hover:bg-muted/20"
                          }`}
                        >
                          <div className="font-bold">{tier.label}</div>
                          <div className="font-mono text-[10px] opacity-85">
                            {paymentMethod === "paypal" ? `$${tier.usd}` : country === "BD" ? `৳${tier.bdt}` : `₹${tier.inr}`}
                          </div>
                        </button>
                      )
                    })}
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-mono text-muted-foreground">Amount Paid (Locked to Plan)</label>
                      <Input
                        type="number"
                        value={amount}
                        readOnly
                        tabIndex={-1}
                        className="h-9 text-xs font-mono bg-muted/40 text-muted-foreground cursor-not-allowed"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-mono text-muted-foreground">Transaction / UTR ID *</label>
                      <Input
                        value={transactionId}
                        onChange={(e) => setTransactionId(e.target.value)}
                        placeholder="e.g. 431209876543"
                        required
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-muted-foreground flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5" />
                      Payment Screenshot (Optional)
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => setScreenshotFile(e.target.files?.[0] || null)}
                      className="w-full text-xs text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-primary/15 file:text-primary hover:file:bg-primary/25 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-mono text-muted-foreground">Note (Optional)</label>
                    <Input
                      value={paymentNote}
                      onChange={(e) => setPaymentNote(e.target.value)}
                      placeholder="Any note for admin..."
                      className="h-9 text-xs"
                    />
                  </div>

                  <Button type="submit" disabled={submittingPayment} className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs">
                    {submittingPayment ? "Submitting..." : "Submit Renewal Request"}
                  </Button>
                </form>

                {/* Request History */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold text-foreground uppercase tracking-wider">Your Renewal Requests</h4>
                  {myRequests.length === 0 ? (
                    <div className="p-6 rounded-xl border border-dashed border-border/60 text-center text-xs text-muted-foreground">
                      No renewal requests submitted yet.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                      {myRequests.map((r) => (
                        <div key={r.id} className="p-3 rounded-xl border border-border/50 bg-muted/10 flex items-center justify-between gap-3">
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-xs font-bold text-foreground flex items-center gap-2">
                              <span className="uppercase">{r.payment_method}</span>
                              <span className="font-mono text-primary">{r.amount} {r.currency}</span>
                            </div>
                            <div className="text-[10px] font-mono text-muted-foreground truncate">
                              TXN: {r.transaction_id} • {new Date(r.created_at).toLocaleDateString()}
                            </div>
                            {r.admin_note && (
                              <div className="text-[10px] text-muted-foreground">Note: {r.admin_note}</div>
                            )}
                          </div>
                          <Badge
                            variant="outline"
                            className={`text-[10px] shrink-0 ${
                              r.status === "approved"
                                ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                : r.status === "rejected"
                                ? "bg-destructive/10 text-destructive border-destructive/30"
                                : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                            }`}
                          >
                            {r.status === "approved" ? (
                              <><CheckCircle2 className="w-3 h-3 mr-1" /> Approved</>
                            ) : r.status === "rejected" ? (
                              <><XCircle className="w-3 h-3 mr-1" /> Rejected</>
                            ) : (
                              <><Clock className="w-3 h-3 mr-1" /> Pending</>
                            )}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

export default Profile
