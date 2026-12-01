import { useState, useEffect } from "react"
import {
  Bell,
  RotateCw,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Clock,
  RefreshCw,
  Send,
  Zap,
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"

interface WebhookLog {
  id: string | number
  session_id: string
  event: string
  url: string
  status_code?: number
  duration_ms?: number
  payload?: any
  created_at?: string
}

export function Webhooks() {
  const [logs, setLogs] = useState<WebhookLog[]>([])
  const [loading, setLoading] = useState(false)
  const [retryingId, setRetryingId] = useState<string | number | null>(null)

  useEffect(() => {
    fetchLogs()
  }, [])

  const fetchLogs = async () => {
    setLoading(true)
    try {
      const res = await api.get("/webhooks/logs")
      const list = res.data?.data || res.data || []
      setLogs(Array.isArray(list) ? list : [])
    } catch (err: any) {
      toast.error("Failed to load webhook delivery logs")
    } finally {
      setLoading(false)
    }
  }

  const handleRetry = async (id: string | number) => {
    setRetryingId(id)
    try {
      await api.post(`/webhooks/logs/${id}/retry`)
      toast.success("Webhook retry dispatched!")
      fetchLogs()
    } catch (err: any) {
      toast.error(err.message || "Failed to retry webhook")
    } finally {
      setRetryingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Bell className="w-5 h-5 text-primary" />
            Webhook Delivery Logs
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Real-time event stream dispatched to your configured endpoint for inbound messages, status changes, and ACKs.
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={fetchLogs} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
          Refresh Stream
        </Button>
      </div>

      {/* Logs Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-border/60 bg-muted/40 text-muted-foreground">
                <th className="py-3 px-4 font-semibold">Session</th>
                <th className="py-3 px-4 font-semibold">Event</th>
                <th className="py-3 px-4 font-semibold">Destination URL</th>
                <th className="py-3 px-4 font-semibold">Response</th>
                <th className="py-3 px-4 font-semibold">Latency</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40 font-sans">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="w-5 h-5 animate-spin mx-auto text-primary mb-2" />
                    Loading webhook logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-muted-foreground">
                    <Bell className="w-8 h-8 mx-auto opacity-30 mb-2" />
                    No webhook events logged yet.
                  </td>
                </tr>
              ) : (
                logs.map((l) => {
                  const isSuccess = (l.status_code || 0) >= 200 && (l.status_code || 0) < 300
                  return (
                    <tr key={l.id} className="hover:bg-muted/30 transition-colors">
                      <td className="py-3 px-4 font-mono font-semibold text-foreground">
                        {l.session_id}
                      </td>

                      <td className="py-3 px-4">
                        <Badge variant="outline" className="text-[10px] font-mono">
                          {l.event}
                        </Badge>
                      </td>

                      <td className="py-3 px-4 font-mono text-muted-foreground truncate max-w-xs" title={l.url}>
                        {l.url}
                      </td>

                      <td className="py-3 px-4">
                        <Badge
                          variant={isSuccess ? "default" : "destructive"}
                          className="text-[10px] font-mono"
                        >
                          {l.status_code || 0}
                        </Badge>
                      </td>

                      <td className="py-3 px-4 font-mono text-muted-foreground">
                        {l.duration_ms || 0} ms
                      </td>

                      <td className="py-3 px-4 text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleRetry(l.id)}
                          disabled={retryingId === l.id}
                          className="h-7 text-xs px-2"
                        >
                          <RotateCw
                            className={`w-3 h-3 mr-1 ${retryingId === l.id ? "animate-spin" : ""}`}
                          />
                          Retry
                        </Button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
