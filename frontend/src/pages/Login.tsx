import { useState, useEffect } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Sparkles, Lock, User, ArrowRight, Eye, EyeOff } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { isTokenValid } from "@/lib/auth"

export function Login() {
  const navigate = useNavigate()
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Auto-redirect ONLY if authenticated with a genuinely valid and unexpired token
  useEffect(() => {
    const valid = isTokenValid()
    if (valid) {
      navigate("/dashboard", { replace: true })
    } else {
      // Clean up any stale, expired or invalid tokens
      try {
        localStorage.removeItem("jwt_token")
        localStorage.removeItem("token")
        localStorage.removeItem("user")
      } catch {}
    }
  }, [navigate])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) {
      toast.error("Please enter both username and password.")
      return
    }

    setLoading(true)
    setError(null)

    try {
      const res = await api.post("/auth/login", {
        username: username.trim(),
        password,
      })

      const token = res.data?.token || (res as any).token || (res.data as any)?.data?.token
      const user = res.data?.user || (res as any).user || (res.data as any)?.data?.user

      if (token) {
        localStorage.setItem("jwt_token", token)
        localStorage.setItem("token", token)
        if (user) {
          localStorage.setItem("user", JSON.stringify(user))
        }
        toast.success("Login successful! Welcome back.")
        navigate("/dashboard")
      } else {
        throw new Error("Invalid response from server. No token received.")
      }
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || "Invalid credentials. Please try again."
      setError(msg)
      toast.error(msg)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed inset-0 z-10 w-full h-full overflow-y-auto overflow-x-hidden bg-background">
      {/* Background Ambient Glows */}
      <div className="fixed inset-0 overflow-hidden pointer-events-none -z-10">
        <div className="absolute -top-40 -left-40 w-96 h-96 bg-primary/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-emerald-500/10 rounded-full blur-3xl" />
      </div>

      <div className="min-h-full w-full flex flex-col items-center justify-center py-6 sm:py-8 px-4">
        <Card className="w-full max-w-md border-border/60 shadow-2xl bg-card/85 backdrop-blur-2xl relative my-auto animate-in fade-in zoom-in-95">
          <CardHeader className="text-center pb-4 pt-5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#25D366] to-[#128C7E] mx-auto flex items-center justify-center text-white shadow-xl shadow-emerald-500/25 mb-3">
              <Sparkles className="w-6 h-6" />
            </div>
            <CardTitle className="text-xl font-bold tracking-tight text-foreground">
              Sign In to WA Platform
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground mt-1">
              Access next-generation WhatsApp AI automation & multi-device tools
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4 pb-6 px-6">
            <form onSubmit={handleLogin} className="space-y-4">
              {error && (
                <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs font-medium">
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Username or Email
                </label>
                <div className="relative">
                  <User className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                  <Input
                    type="text"
                    required
                    placeholder="Enter your username or email"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="pl-9 h-10 text-xs"
                    autoComplete="username"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                  <Input
                    type={showPassword ? "text" : "password"}
                    required
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="pl-9 pr-9 h-10 text-xs"
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-3 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                    title={showPassword ? "Hide password" : "Show password"}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                variant="whatsapp"
                disabled={loading}
                className="w-full h-10 gap-2 mt-2 font-medium"
              >
                <span>{loading ? "Authenticating..." : "Sign In to Dashboard"}</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </form>

            <div className="text-center pt-2 text-xs text-muted-foreground space-y-2">
              <div>
                Don't have an account?{" "}
                <Link to="/register" className="text-primary hover:underline font-medium">
                  Create an account (7-day free trial)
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
