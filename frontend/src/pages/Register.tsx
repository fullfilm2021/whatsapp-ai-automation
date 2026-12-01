import { useState, useEffect, useRef } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  Sparkles,
  Lock,
  User,
  Mail,
  Phone,
  Gift,
  Key,
  Globe,
  ArrowRight,
  Eye,
  EyeOff,
  ChevronDown,
  Check,
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { isTokenValid } from "@/lib/auth"

export function Register() {
  const navigate = useNavigate()
  const [username, setUsername] = useState("")
  const [email, setEmail] = useState("")
  const [country, setCountry] = useState("IN")
  const [countryOpen, setCountryOpen] = useState(false)
  const countryRef = useRef<HTMLDivElement>(null)

  // Close dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (countryRef.current && !countryRef.current.contains(e.target as Node)) {
        setCountryOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [])
  const [phoneNumber, setPhoneNumber] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [geminiApiKey, setGeminiApiKey] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)

  // Auto-redirect ONLY if authenticated with a genuinely valid and unexpired token
  useEffect(() => {
    const valid = isTokenValid()
    if (valid) {
      navigate("/dashboard", { replace: true })
    } else {
      try {
        localStorage.removeItem("jwt_token")
        localStorage.removeItem("token")
        localStorage.removeItem("user")
      } catch {}
    }
  }, [navigate])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !email.trim() || !password || !phoneNumber.trim()) {
      toast.error("Please fill in all required fields.")
      return
    }

    if (password !== confirmPassword) {
      toast.error("Passwords do not match.")
      return
    }

    if (password.length < 6) {
      toast.error("Password must be at least 6 characters.")
      return
    }

    const prefix = country === "BD" ? "+880" : "+91"
    const cleanPhone = phoneNumber.trim().replace(/^0+/, "")
    const fullPhone = phoneNumber.startsWith("+") ? phoneNumber.trim() : `${prefix}${cleanPhone}`

    setLoading(true)
    try {
      const res = await api.post("/auth/register", {
        username: username.trim(),
        email: email.trim(),
        country,
        phoneNumber: fullPhone,
        password,
        geminiApiKey: geminiApiKey.trim() || null,
      })

      const token = res.data?.data?.token || res.data?.token
      const user = res.data?.data?.user || res.data?.user

      if (token) {
        localStorage.setItem("jwt_token", token)
        localStorage.setItem("token", token)
      }
      if (user) {
        localStorage.setItem("user", JSON.stringify(user))
      }

      toast.success("Account created! 7-day free trial activated.")
      navigate("/dashboard")
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || "Registration failed"
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-10 w-full h-full overflow-y-auto overflow-x-hidden bg-background">
      {/* Glow Effects */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none -z-10">
        <div className="absolute -top-40 -left-40 w-96 h-96 bg-primary/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl" />
      </div>

      <div className="min-h-full w-full flex flex-col items-center justify-center py-6 sm:py-8 px-4">
        <Card className="w-full max-w-md bg-card/85 backdrop-blur-xl border-border shadow-2xl relative my-auto animate-in fade-in zoom-in-95">
          <CardHeader className="text-center pb-2 pt-4 px-5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#25D366] to-[#128C7E] flex items-center justify-center text-white mx-auto mb-2 shadow-lg shadow-emerald-500/20">
              <Sparkles className="w-5 h-5 fill-white/20" />
            </div>
            <CardTitle className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
              Create WA Platform Account
            </CardTitle>
            <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5">
              Supercharge your WhatsApp with Google Gemini AI & Multi-Device Automation
            </p>
          </CardHeader>

          <CardContent className="space-y-3 pb-5 px-5">
            {/* Trial Banner */}
            <div className="p-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 flex items-start gap-2">
              <Gift className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
              <div className="text-[11px] text-muted-foreground leading-snug">
                <span className="font-semibold text-emerald-500">7-Day Free Trial Included!</span>{" "}
                Full access to Gemini 3.5 AI, Neural Voice Notes & Broadcast. ₹299 INR / $5 USD afterwards.
              </div>
            </div>

            <form onSubmit={handleSubmit} className="space-y-2.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Username *</label>
                <div className="relative">
                  <User className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
                  <Input
                    required
                    placeholder="e.g. digital_hub"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="pl-9 h-9 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Email Address *</label>
                <div className="relative">
                  <Mail className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
                  <Input
                    required
                    type="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="pl-9 h-9 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-5 gap-2">
                <div className="col-span-2 space-y-1 relative" ref={countryRef}>
                  <label className="text-xs font-medium text-foreground">Country *</label>
                  <button
                    type="button"
                    onClick={() => setCountryOpen(!countryOpen)}
                    className="w-full h-9 rounded-md border border-input bg-background/80 hover:bg-accent/40 px-2 text-xs text-foreground shadow-sm flex items-center justify-between transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
                  >
                    <span className="truncate flex items-center gap-1 font-medium">
                      <span>{country === "IN" ? "🇮🇳" : "🇧🇩"}</span>
                      <span>{country === "IN" ? "India (+91)" : "BD (+880)"}</span>
                    </span>
                    <ChevronDown className={`w-3.5 h-3.5 text-muted-foreground transition-transform duration-200 shrink-0 ${countryOpen ? "rotate-180" : ""}`} />
                  </button>

                  {countryOpen && (
                    <div className="absolute top-[calc(100%+4px)] left-0 w-48 z-50 rounded-xl border border-border bg-card/95 backdrop-blur-xl shadow-2xl p-1 animate-in fade-in zoom-in-95">
                      <button
                        type="button"
                        onClick={() => {
                          setCountry("IN")
                          setCountryOpen(false)
                        }}
                        className={`w-full px-2.5 py-2 text-left text-xs rounded-lg flex items-center justify-between transition-colors cursor-pointer ${
                          country === "IN"
                            ? "bg-primary/15 text-primary font-semibold"
                            : "text-foreground hover:bg-accent"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className="text-sm">🇮🇳</span>
                          <span>India (+91)</span>
                        </span>
                        {country === "IN" && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCountry("BD")
                          setCountryOpen(false)
                        }}
                        className={`w-full px-2.5 py-2 text-left text-xs rounded-lg flex items-center justify-between transition-colors mt-0.5 cursor-pointer ${
                          country === "BD"
                            ? "bg-primary/15 text-primary font-semibold"
                            : "text-foreground hover:bg-accent"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className="text-sm">🇧🇩</span>
                          <span>Bangladesh (+880)</span>
                        </span>
                        {country === "BD" && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                      </button>
                    </div>
                  )}
                </div>

                <div className="col-span-3 space-y-1">
                  <label className="text-xs font-medium text-foreground">WhatsApp Number *</label>
                  <div className="relative">
                    <Phone className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
                    <Input
                      required
                      placeholder={country === "IN" ? "9876543210" : "1712345678"}
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      className="pl-9 h-9 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-foreground">Password *</label>
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="text-[10px] text-muted-foreground hover:text-foreground flex items-center gap-1 cursor-pointer"
                      title={showPassword ? "Hide password" : "Show password"}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      <span>{showPassword ? "Hide" : "Show"}</span>
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
                    <Input
                      required
                      type={showPassword ? "text" : "password"}
                      placeholder="Min 6 chars"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="pl-9 h-9 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Confirm *</label>
                  <Input
                    required
                    type={showPassword ? "text" : "password"}
                    placeholder="Re-enter password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="h-9 text-xs mt-[18px] sm:mt-0"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground flex items-center justify-between">
                  <span>Gemini API Key (Optional)</span>
                  <span className="text-[10px] text-muted-foreground">Free on Google AI Studio</span>
                </label>
                <div className="relative">
                  <Key className="w-3.5 h-3.5 absolute left-3 top-3 text-muted-foreground" />
                  <Input
                    type="password"
                    placeholder="AIzaSy..."
                    value={geminiApiKey}
                    onChange={(e) => setGeminiApiKey(e.target.value)}
                    className="pl-9 h-9 text-xs font-mono"
                  />
                </div>
              </div>

              <Button
                type="submit"
                variant="whatsapp"
                className="w-full h-10 text-xs font-semibold gap-1.5 shadow-md mt-1 cursor-pointer"
                disabled={loading}
              >
                <span>{loading ? "Creating Account..." : "Start 7-Day Free Trial"}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Button>
            </form>

            <div className="text-center pt-2 text-xs text-muted-foreground space-y-1.5">
              <div>
                Already have an account?{" "}
                <Link to="/login" className="text-primary hover:underline font-medium">
                  Sign In
                </Link>
              </div>
              <div>
                <a href="/" className="hover:underline text-muted-foreground/80 text-[11px]">
                  ← Back to Home
                </a>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
