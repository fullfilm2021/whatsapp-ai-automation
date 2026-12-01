import { useState, useEffect } from "react"
import {
  Key,
  Plus,
  Copy,
  Check,
  ShieldAlert,
  Trash2,
  Clock,
  RefreshCw,
  Zap,
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface ApiKeyItem {
  id: string | number
  name: string
  key?: string
  api_key?: string
  rate_limit?: number
  rateLimit?: number
  requests_count?: number
  status?: string
  created_at?: string
  last_used_at?: string
}

export function ApiKeys() {
  const [keys, setKeys] = useState<ApiKeyItem[]>([])
  const [loading, setLoading] = useState(false)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [keyName, setKeyName] = useState("")
  const [rateLimit, setRateLimit] = useState(60)
  const [creating, setCreating] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  useEffect(() => {
    fetchKeys()
  }, [])

  const fetchKeys = async () => {
    setLoading(true)
    try {
      const res = await api.get("/apikeys")
      const list = res.data?.data || res.data || []
      setKeys(Array.isArray(list) ? list : [])
    } catch (err: any) {
      toast.error("Failed to load API keys")
    } finally {
      setLoading(false)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!keyName.trim()) return

    setCreating(true)
    try {
      const res = await api.post("/apikeys", {
        name: keyName.trim(),
        rateLimit,
      })
      toast.success("API key generated successfully!")
      setShowCreateModal(false)
      setKeyName("")
      fetchKeys()
    } catch (err: any) {
      toast.error(err.message || "Failed to generate key")
    } finally {
      setCreating(false)
    }
  }

  const handleRevoke = async (id: string | number) => {
    const confirmed = await modalConfirm({
      title: "Revoke API Key",
      message: "Are you sure you want to revoke this API key? Applications using it will lose access immediately.",
      type: "danger",
      confirmText: "Revoke Key",
    })
    if (!confirmed) return
    try {
      await api.patch(`/apikeys/${id}/revoke`)
      toast.success("API key revoked")
      fetchKeys()
    } catch (err: any) {
      toast.error(err.message || "Failed to revoke API key")
    }
  }

  const copyToClipboard = (keyStr: string) => {
    navigator.clipboard.writeText(keyStr)
    setCopiedKey(keyStr)
    toast.success("API key copied to clipboard!")
    setTimeout(() => setCopiedKey(null), 2500)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Key className="w-5 h-5 text-primary" />
            Developer API Keys
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Authenticate external software, Zapier, Webhooks, or custom microservices against our WhatsApp REST API.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchKeys} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setShowCreateModal(true)}>
            <Plus className="w-4 h-4 mr-1.5" />
            Generate New Key
          </Button>
        </div>
      </div>

      {/* Security Caution Box */}
      <Card className="border-amber-500/25 bg-amber-500/5">
        <CardContent className="p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
          <div className="text-xs">
            <p className="font-semibold text-amber-500">Keep your API keys secret</p>
            <p className="text-muted-foreground mt-0.5">
              API keys grant programmatic access to send messages and trigger automation on your linked WhatsApp numbers. Never commit your keys into public GitHub repositories.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Keys Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                <th className="py-3 px-4 font-semibold">Key Name</th>
                <th className="py-3 px-4 font-semibold">Token / Secret</th>
                <th className="py-3 px-4 font-semibold">Rate Limit</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40 font-sans">
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto text-primary mb-2" />
                    Loading API keys...
                  </td>
                </tr>
              ) : keys.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-muted-foreground">
                    <Key className="w-8 h-8 mx-auto opacity-30 mb-2" />
                    No API keys created yet. Generate one to begin integrating.
                  </td>
                </tr>
              ) : (
                keys.map((k) => {
                  const keyToken = k.key || k.api_key || "sk_live_••••••••••••••••"
                  const isRevoked = k.status === "revoked"

                  return (
                    <tr key={k.id} className="hover:bg-muted/30 transition-colors">
                      <td className="py-3 px-4">
                        <span className="font-semibold text-foreground block">{k.name}</span>
                        <span className="text-[10px] text-muted-foreground font-mono">
                          ID: #{k.id}
                        </span>
                      </td>

                      <td className="py-3 px-4 font-mono">
                        <div className="flex items-center gap-2">
                          <span className="text-muted-foreground bg-muted/60 px-2 py-1 rounded text-[11px] truncate max-w-[200px]">
                            {keyToken}
                          </span>
                          {!isRevoked && (
                            <button
                              onClick={() => copyToClipboard(keyToken)}
                              className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                              title="Copy API key"
                            >
                              {copiedKey === keyToken ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono">
                        <Badge variant="outline" className="text-[10px]">
                          <Zap className="w-3 h-3 text-amber-500 mr-1" />
                          {k.rate_limit || k.rateLimit || 60} req/min
                        </Badge>
                      </td>

                      <td className="py-3 px-4">
                        <Badge
                          variant={isRevoked ? "destructive" : "default"}
                          className="text-[10px]"
                        >
                          {isRevoked ? "Revoked" : "Active"}
                        </Badge>
                      </td>

                      <td className="py-3 px-4 text-right">
                        {!isRevoked && (
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => handleRevoke(k.id)}
                            className="h-7 text-xs px-2"
                          >
                            <Trash2 className="w-3 h-3 mr-1" /> Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Create Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-sm bg-card shadow-2xl border-border animate-in fade-in zoom-in-95">
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <Key className="w-4 h-4 text-primary" />
                Generate API Key
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Key Identifier / Name *</label>
                  <Input
                    required
                    placeholder="e.g. Production Webhook Server"
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Rate Limit (Requests / Minute)</label>
                  <Input
                    type="number"
                    min={10}
                    max={600}
                    value={rateLimit}
                    onChange={(e) => setRateLimit(parseInt(e.target.value) || 60)}
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" type="submit" disabled={creating}>
                    {creating ? "Generating..." : "Generate Key"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}
