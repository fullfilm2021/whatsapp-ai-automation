import { useState, useEffect } from "react"
import {
  BookBookmark,
  Code2,
  Copy,
  Check,
  Send,
  Play,
  Terminal,
  Server,
  Layers,
  Sparkles,
  Key,
  Smartphone,
  CheckCircle2,
  ExternalLink,
  Search,
  RefreshCw,
  Clock,
  Shield,
  FileText,
  HelpCircle,
  Database,
  Lock,
} from "lucide-react"
import { Link } from "react-router-dom"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"

interface ApiEndpoint {
  id: string
  method: "GET" | "POST" | "PUT" | "DELETE"
  path: string
  title: string
  description: string
  category: "Auth" | "Sessions" | "Messaging" | "Contacts" | "Broadcast" | "Knowledge Base" | "Reminders" | "Ignored Numbers"
  body?: Record<string, any>
  responseSample: Record<string, any>
}

const ENDPOINTS: ApiEndpoint[] = [
  // Auth
  {
    id: "auth-login",
    method: "POST",
    path: "/auth/login",
    title: "User Login / JWT Token",
    description: "Authenticate with email and password to receive a bearer JWT token.",
    category: "Auth",
    body: {
      email: "admin@example.com",
      password: "password123",
    },
    responseSample: {
      status: true,
      token: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      user: {
        id: 1,
        name: "Admin",
        email: "admin@example.com",
        role: "admin",
      },
    },
  },

  // Sessions
  {
    id: "get-sessions",
    method: "GET",
    path: "/sessions",
    title: "List All WhatsApp Sessions",
    description: "Retrieve all WhatsApp device connections, health status, and linked phone numbers.",
    category: "Sessions",
    responseSample: {
      status: true,
      sessions: [
        {
          session_id: "office_wa",
          name: "Main Office Line",
          phone_number: "919876543210",
          status: "CONNECTED",
          is_connected: true,
        },
      ],
    },
  },
  {
    id: "create-session",
    method: "POST",
    path: "/sessions",
    title: "Create WhatsApp Session",
    description: "Initialize a new Baileys multi-device socket session.",
    category: "Sessions",
    body: {
      sessionId: "support_desk",
      name: "Customer Support Desk",
    },
    responseSample: {
      status: true,
      message: "Session initialized successfully",
      sessionId: "support_desk",
    },
  },
  {
    id: "get-qr",
    method: "GET",
    path: "/sessions/{sessionId}/qr",
    title: "Get Session QR Code",
    description: "Retrieve real-time base64 QR code to scan with WhatsApp phone camera.",
    category: "Sessions",
    responseSample: {
      status: true,
      qr: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA...",
      statusText: "SCAN_QR_CODE",
    },
  },
  {
    id: "get-pairing",
    method: "GET",
    path: "/sessions/{sessionId}/pairing-code?phoneNumber={phoneNumber}",
    title: "Get 8-Digit Pairing Code",
    description: "Request an 8-character pairing code without needing a camera scan.",
    category: "Sessions",
    responseSample: {
      status: true,
      pairingCode: "ABCD-1234",
      expiresIn: 120,
    },
  },
  {
    id: "restart-session",
    method: "POST",
    path: "/sessions/{sessionId}/restart",
    title: "Restart WhatsApp Session",
    description: "Re-establish WebSocket connection for a disconnected or stalled device.",
    category: "Sessions",
    responseSample: {
      status: true,
      message: "Session restarted successfully",
    },
  },

  // Messaging
  {
    id: "send-text",
    method: "POST",
    path: "/messages/send",
    title: "Send Text Message",
    description: "Send high-throughput WhatsApp text message with optional Spintax support.",
    category: "Messaging",
    body: {
      sessionId: "{sessionId}",
      to: "{recipient}",
      text: "Hello from our WhatsApp REST API!",
    },
    responseSample: {
      status: true,
      message: "Message sent successfully",
      data: {
        messageId: "3EB09F2A1B8C",
        timestamp: 1729000000,
        status: "SENT",
      },
    },
  },
  {
    id: "send-media",
    method: "POST",
    path: "/messages/send-media",
    title: "Send Media / Document",
    description: "Send an image, audio note, video, or PDF invoice with an optional caption.",
    category: "Messaging",
    body: {
      sessionId: "{sessionId}",
      to: "{recipient}",
      mediaUrl: "https://example.com/invoice.pdf",
      caption: "Here is your invoice for August",
      filename: "invoice.pdf",
    },
    responseSample: {
      status: true,
      message: "Media sent successfully",
      data: {
        messageId: "3EB09F2A1B8D",
      },
    },
  },
  {
    id: "send-location",
    method: "POST",
    path: "/messages/send-location",
    title: "Send GPS Location Pin",
    description: "Send physical coordinates, venue name, and address to a customer.",
    category: "Messaging",
    body: {
      sessionId: "{sessionId}",
      to: "{recipient}",
      latitude: 22.5726,
      longitude: 88.3639,
      name: "Kolkata Central Office",
      address: "Park Street, Kolkata, WB, India",
    },
    responseSample: {
      status: true,
      message: "Location sent successfully",
    },
  },
  {
    id: "send-reaction",
    method: "POST",
    path: "/messages/send-reaction",
    title: "Send Reaction",
    description: "React to an existing message using a reaction symbol or code.",
    category: "Messaging",
    body: {
      sessionId: "{sessionId}",
      to: "{recipient}",
      messageId: "3EB09F2A1B8C",
      emoji: "like",
    },
    responseSample: {
      status: true,
      message: "Reaction sent successfully",
    },
  },

  // Contacts
  {
    id: "check-number",
    method: "POST",
    path: "/contacts/check-number",
    title: "Verify WhatsApp Number",
    description: "Query WhatsApp servers to check if a phone number is registered and active.",
    category: "Contacts",
    body: {
      sessionId: "{sessionId}",
      phoneNumber: "{recipient}",
    },
    responseSample: {
      status: true,
      exists: true,
      jid: "919876543210@s.whatsapp.net",
      formatted: "+91 98765 43210",
    },
  },
  {
    id: "list-contacts",
    method: "GET",
    path: "/contacts?limit=50",
    title: "List Synced Contacts",
    description: "Retrieve phonebook entries, profile pictures, and business statuses.",
    category: "Contacts",
    responseSample: {
      status: true,
      data: [
        {
          jid: "919876543210@s.whatsapp.net",
          name: "Rahul Roy",
          phone: "919876543210",
          isBusiness: false,
        },
      ],
      total: 1,
    },
  },

  // Broadcast
  {
    id: "create-broadcast",
    method: "POST",
    path: "/broadcast/send",
    title: "Enqueue Mass Broadcast",
    description: "Enqueue anti-ban broadcast with human jitter delay (3s-7s) and personalized Spintax.",
    category: "Broadcast",
    body: {
      sessionId: "{sessionId}",
      recipients: ["919876543210", "919876543211"],
      message: "{Hello|Hi} {{name}}, {our special offer|festive deal} is here!",
      delayMin: 3,
      delayMax: 7,
    },
    responseSample: {
      status: true,
      message: "Broadcast campaign created",
      campaignId: "camp_1729000000",
      totalRecipients: 2,
    },
  },

  // Knowledge Base
  {
    id: "kb-query",
    method: "POST",
    path: "/knowledge-base/query",
    title: "Query Vector Knowledge Base (RAG)",
    description: "Run 768-dimensional semantic similarity search across uploaded PDF documents.",
    category: "Knowledge Base",
    body: {
      query: "When is the last date for admission form submission?",
      threshold: 0.65,
      limit: 3,
    },
    responseSample: {
      status: true,
      matches: [
        {
          chunk_id: "chk_102",
          document_name: "NSOU_Admission_Notice_2026.pdf",
          score: 0.892,
          content: "The final date for online submission of application forms is 30th September 2026.",
        },
      ],
    },
  },

  // Ignored Numbers
  {
    id: "ignore-add",
    method: "POST",
    path: "/ignore-number",
    title: "Add Ignored / Blocked Number",
    description: "Prevent Gemini AI from triggering automatic replies to this phone number.",
    category: "Ignored Numbers",
    body: {
      phone_number: "{recipient}",
      note: "Do not trigger Gemini AI auto-reply",
    },
    responseSample: {
      status: true,
      message: "Phone number added to ignore list successfully.",
    },
  },
  {
    id: "ignore-list",
    method: "GET",
    path: "/ignore-number",
    title: "List Ignored Numbers",
    description: "Retrieve all numbers protected by anti-bot loop and blacklists.",
    category: "Ignored Numbers",
    responseSample: {
      status: true,
      data: [
        {
          phone_number: "919876543210",
          note: "Do not trigger Gemini AI",
          created_at: "2026-09-15T09:00:00Z",
        },
      ],
      total: 1,
    },
  },
]

export function ApiDocs() {
  const [endpoints] = useState<ApiEndpoint[]>(ENDPOINTS)
  const [selectedEndpoint, setSelectedEndpoint] = useState<ApiEndpoint>(ENDPOINTS[0])
  const [searchQuery, setSearchQuery] = useState("")
  const [activeCategory, setActiveCategory] = useState<string>("All")
  const [activeSnippetLang, setActiveSnippetLang] = useState<"curl" | "node" | "python" | "php">("curl")

  // Credentials & Auto-fill State
  const [apiKeys, setApiKeys] = useState<any[]>([])
  const [selectedApiKey, setSelectedApiKey] = useState<string>("")
  const [sessions, setSessions] = useState<any[]>([])
  const [selectedSessionId, setSelectedSessionId] = useState<string>("default")
  const [testRecipient, setTestRecipient] = useState<string>("919876543210")
  const [autoInject, setAutoInject] = useState<boolean>(true)

  // Interactive Live Runner State
  const [requestBodyInput, setRequestBodyInput] = useState<string>("")
  const [running, setRunning] = useState<boolean>(false)
  const [executionResult, setExecutionResult] = useState<any | null>(null)
  const [latencyMs, setLatencyMs] = useState<number | null>(null)
  const [httpStatus, setHttpStatus] = useState<number | null>(null)

  // Copy feedback
  const [copiedSection, setCopiedSection] = useState<string | null>(null)

  const originUrl = window.location.origin
  const baseUrl = `${originUrl}/api`

  useEffect(() => {
    fetchCredentials()
  }, [])

  useEffect(() => {
    // When selected endpoint changes, populate runner body
    if (selectedEndpoint.body) {
      const resolved = resolvePlaceholders(JSON.stringify(selectedEndpoint.body, null, 2))
      setRequestBodyInput(resolved)
    } else {
      setRequestBodyInput("")
    }
    setExecutionResult(null)
    setHttpStatus(null)
    setLatencyMs(null)
  }, [selectedEndpoint, selectedApiKey, selectedSessionId, testRecipient, autoInject])

  const fetchCredentials = async () => {
    try {
      const [keysRes, sessRes] = await Promise.allSettled([
        api.get("/apikeys"),
        api.get("/sessions"),
      ])

      if (keysRes.status === "fulfilled") {
        const kList = keysRes.value.data?.keys || keysRes.value.data || []
        setApiKeys(Array.isArray(kList) ? kList : [])
        if (kList.length > 0 && kList[0].key) {
          setSelectedApiKey(kList[0].key)
        }
      }

      if (sessRes.status === "fulfilled") {
        const sList = sessRes.value.data?.sessions || sessRes.value.data || []
        setSessions(Array.isArray(sList) ? sList : [])
        if (sList.length > 0) {
          const firstConn = sList.find((s: any) => String(s.status).toUpperCase() === "CONNECTED")
          setSelectedSessionId(firstConn ? (firstConn.session_id || firstConn.id) : (sList[0].session_id || sList[0].id || "default"))
        }
      }
    } catch (e) {}
  }

  const resolvePlaceholders = (text: string) => {
    const keyVal = autoInject && selectedApiKey ? selectedApiKey : "<YOUR_API_KEY>"
    const sessVal = autoInject && selectedSessionId ? selectedSessionId : "<SESSION_ID>"
    const phoneVal = autoInject && testRecipient ? testRecipient : "919876543210"

    return text
      .replace(/\{apiKey\}/g, keyVal)
      .replace(/<YOUR_API_KEY>/g, keyVal)
      .replace(/\{sessionId\}/g, sessVal)
      .replace(/\{phoneNumber\}/g, phoneVal)
      .replace(/\{recipient\}/g, phoneVal)
  }

  const resolvedPath = resolvePlaceholders(selectedEndpoint.path)
  const fullUrl = `${baseUrl}${resolvedPath}`

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    setCopiedSection(label)
    toast.success(`Copied ${label} to clipboard`)
    setTimeout(() => setCopiedSection(null), 2000)
  }

  // Code Generators
  const generateCurl = () => {
    const key = autoInject && selectedApiKey ? selectedApiKey : "<YOUR_API_KEY>"
    let cmd = `curl -X ${selectedEndpoint.method} "${fullUrl}" \\\n`
    cmd += `  -H "Content-Type: application/json" \\\n`
    cmd += `  -H "x-api-key: ${key}"`

    if (selectedEndpoint.body) {
      cmd += ` \\\n  -d '${resolvePlaceholders(JSON.stringify(selectedEndpoint.body))}'`
    }
    return cmd
  }

  const generateNode = () => {
    const key = autoInject && selectedApiKey ? selectedApiKey : "<YOUR_API_KEY>"
    let code = `const res = await fetch("${fullUrl}", {\n`
    code += `  method: "${selectedEndpoint.method}",\n`
    code += `  headers: {\n`
    code += `    "Content-Type": "application/json",\n`
    code += `    "x-api-key": "${key}"\n`
    code += `  }`
    if (selectedEndpoint.body) {
      code += `,\n  body: JSON.stringify(${resolvePlaceholders(JSON.stringify(selectedEndpoint.body, null, 4))})\n`
    } else {
      code += `\n`
    }
    code += `});\nconst data = await res.json();\nconsole.log(data);`
    return code
  }

  const generatePython = () => {
    const key = autoInject && selectedApiKey ? selectedApiKey : "<YOUR_API_KEY>"
    let code = `import requests\n\n`
    code += `url = "${fullUrl}"\n`
    code += `headers = {\n`
    code += `    "x-api-key": "${key}",\n`
    code += `    "Content-Type": "application/json"\n`
    code += `}\n`
    if (selectedEndpoint.body) {
      code += `payload = ${resolvePlaceholders(JSON.stringify(selectedEndpoint.body, null, 4))}\n`
      code += `response = requests.${selectedEndpoint.method.toLowerCase()}(url, headers=headers, json=payload)\n`
    } else {
      code += `response = requests.${selectedEndpoint.method.toLowerCase()}(url, headers=headers)\n`
    }
    code += `print(response.json())`
    return code
  }

  const generatePhp = () => {
    const key = autoInject && selectedApiKey ? selectedApiKey : "<YOUR_API_KEY>"
    let code = `<?php\n`
    code += `$ch = curl_init("${fullUrl}");\n`
    code += `curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);\n`
    code += `curl_setopt($ch, CURLOPT_CUSTOMREQUEST, "${selectedEndpoint.method}");\n`
    code += `curl_setopt($ch, CURLOPT_HTTPHEADER, [\n`
    code += `    'Content-Type: application/json',\n`
    code += `    'x-api-key: ${key}'\n`
    code += `]);\n`
    if (selectedEndpoint.body) {
      code += `$payload = '${resolvePlaceholders(JSON.stringify(selectedEndpoint.body))}';\n`
      code += `curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);\n`
    }
    code += `$response = curl_exec($ch);\n`
    code += `curl_close($ch);\n`
    code += `echo $response;`
    return code
  }

  // Live API Runner Execution
  const executeApiRequest = async () => {
    setRunning(true)
    setExecutionResult(null)
    const startTime = performance.now()

    try {
      let parsedBody: any = undefined
      if (selectedEndpoint.method !== "GET" && requestBodyInput.trim()) {
        try {
          parsedBody = JSON.parse(requestBodyInput)
        } catch (e: any) {
          toast.error("Invalid JSON format in Request Body")
          setRunning(false)
          return
        }
      }

      // We call through our authenticated api instance
      let res: any
      if (selectedEndpoint.method === "GET") {
        res = await api.get(resolvedPath)
      } else if (selectedEndpoint.method === "POST") {
        res = await api.post(resolvedPath, parsedBody)
      } else if (selectedEndpoint.method === "PUT") {
        res = await api.put(resolvedPath, parsedBody)
      } else if (selectedEndpoint.method === "DELETE") {
        res = await api.delete(resolvedPath)
      }

      const elapsed = Math.round(performance.now() - startTime)
      setLatencyMs(elapsed)
      setHttpStatus(200)
      setExecutionResult(res.data)
      toast.success(`Request completed in ${elapsed}ms`)
    } catch (err: any) {
      const elapsed = Math.round(performance.now() - startTime)
      setLatencyMs(elapsed)
      setHttpStatus(err.response?.status || 500)
      setExecutionResult(err.response?.data || { error: err.message })
      toast.error(`Request failed: ${err.message}`)
    } finally {
      setRunning(false)
    }
  }

  // Filter endpoints
  const categories = ["All", ...Array.from(new Set(ENDPOINTS.map((e) => e.category)))]
  const filteredEndpoints = endpoints.filter((e) => {
    const matchesCat = activeCategory === "All" || e.category === activeCategory
    const q = searchQuery.toLowerCase().trim()
    const matchesQ =
      !q ||
      e.title.toLowerCase().includes(q) ||
      e.path.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      e.method.toLowerCase().includes(q)
    return matchesCat && matchesQ
  })

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground flex items-center gap-2">
            <BookBookmark className="w-6 h-6 text-primary" /> Developer REST API & Live Sandbox
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Interactive documentation, real-time live API runner, and auto-generated snippets for cURL, Node.js, Python, and PHP.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline" className="rounded-full gap-1.5 text-xs">
            <Link to="/apikeys">
              <Key className="w-3.5 h-3.5 text-amber-500" /> Manage API Keys
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline" className="rounded-full gap-1.5 text-xs">
            <Link to="/sessions">
              <Smartphone className="w-3.5 h-3.5 text-primary" /> Manage Sessions
            </Link>
          </Button>
        </div>
      </div>

      {/* Interactive Credentials & Auto-Inject Bar */}
      <Card className="border-border/60 shadow-sm bg-gradient-to-r from-card via-card to-primary/[0.03]">
        <CardContent className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* 1. Base Endpoint */}
            <div className="p-3.5 rounded-xl border border-border/60 bg-muted/10 flex flex-col justify-between">
              <div>
                <span className="text-[10px] font-bold font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5 mb-1.5">
                  <Server className="w-3.5 h-3.5 text-primary" /> Base API Endpoint
                </span>
                <code className="text-xs font-mono font-bold text-amber-400 block truncate">
                  {baseUrl}
                </code>
              </div>
              <div className="flex items-center justify-between mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground">
                <span>Auth: <code>x-api-key</code></span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px] gap-1"
                  onClick={() => copyText(baseUrl, "Base URL")}
                >
                  {copiedSection === "Base URL" ? <Check className="w-3 h-3 text-primary" /> : <Copy className="w-3 h-3" />}
                  Copy
                </Button>
              </div>
            </div>

            {/* 2. Active API Key Selector */}
            <div className="p-3.5 rounded-xl border border-border/60 bg-muted/10 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-bold font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Key className="w-3.5 h-3.5 text-amber-500" /> Active API Key
                  </span>
                  <Link to="/apikeys" className="text-[11px] text-primary hover:underline font-semibold">
                    + New Key
                  </Link>
                </div>
                {apiKeys.length > 0 ? (
                  <select
                    value={selectedApiKey}
                    onChange={(e) => setSelectedApiKey(e.target.value)}
                    className="w-full h-8 text-xs font-mono rounded-lg bg-background border border-border/60 px-2 text-foreground focus:outline-none focus:border-primary"
                  >
                    {apiKeys.map((k, i) => (
                      <option key={k.id || i} value={k.key}>
                        {k.name || "API Key"} ({k.key ? `${k.key.substring(0, 8)}...` : "Active"})
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    value={selectedApiKey}
                    onChange={(e) => setSelectedApiKey(e.target.value)}
                    placeholder="Paste or generate API key"
                    className="h-8 text-xs font-mono"
                  />
                )}
              </div>
              <div className="flex items-center justify-between mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground">
                <span className="truncate max-w-[160px] font-mono">{selectedApiKey ? `${selectedApiKey.substring(0, 12)}...` : "No key loaded"}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px] gap-1"
                  disabled={!selectedApiKey}
                  onClick={() => copyText(selectedApiKey, "API Key")}
                >
                  {copiedSection === "API Key" ? <Check className="w-3 h-3 text-primary" /> : <Copy className="w-3 h-3" />}
                  Copy
                </Button>
              </div>
            </div>

            {/* 3. Target WhatsApp Session Selector */}
            <div className="p-3.5 rounded-xl border border-border/60 bg-muted/10 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-bold font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-primary" /> Target Session
                  </span>
                  <Link to="/sessions" className="text-[11px] text-primary hover:underline font-semibold">
                    + Add Session
                  </Link>
                </div>
                {sessions.length > 0 ? (
                  <select
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="w-full h-8 text-xs font-mono rounded-lg bg-background border border-border/60 px-2 text-foreground focus:outline-none focus:border-primary"
                  >
                    {sessions.map((s, i) => {
                      const id = s.session_id || s.id || `sess_${i}`
                      const isConn = String(s.status).toUpperCase() === "CONNECTED"
                      return (
                        <option key={id} value={id}>
                          {isConn ? "●" : "○"} {s.name || id} {s.phone_number ? `(+${s.phone_number})` : ""}
                        </option>
                      )
                    })}
                  </select>
                ) : (
                  <Input
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    placeholder="default"
                    className="h-8 text-xs font-mono"
                  />
                )}
              </div>
              <div className="flex items-center justify-between mt-2 pt-2 border-t border-border/40 text-[11px] text-muted-foreground">
                <span>Session ID: <code className="text-primary">{selectedSessionId}</code></span>
                <Badge variant="outline" className="text-[10px] text-primary border-primary/30">
                  Target
                </Badge>
              </div>
            </div>
          </div>

          {/* Quick Controls Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border/40 text-xs">
            <label className="flex items-center gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
              <input
                type="checkbox"
                checked={autoInject}
                onChange={(e) => setAutoInject(e.target.checked)}
                className="w-4 h-4 rounded text-primary focus:ring-primary accent-primary"
              />
              <span>Auto-inject active API Key & Session ID into code snippets and live runner</span>
            </label>

            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">Test Recipient:</span>
              <Input
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                placeholder="919876543210"
                className="h-7 w-36 text-xs font-mono"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main Grid: Endpoints Directory (Left) + Interactive Sandbox (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Searchable Endpoints Directory (4 Cols) */}
        <div className="lg:col-span-4 space-y-3">
          {/* Search Input */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter endpoints..."
              className="pl-9 h-9 text-xs"
            />
          </div>

          {/* Category Filter Pills */}
          <div className="flex flex-wrap gap-1">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`text-[11px] px-2.5 py-1 rounded-md transition-colors font-medium ${
                  activeCategory === cat
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "bg-muted/40 text-muted-foreground hover:bg-muted"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Endpoint List */}
          <div className="space-y-1.5 max-h-[600px] overflow-y-auto pr-1">
            {filteredEndpoints.map((ep) => {
              const isSelected = selectedEndpoint.id === ep.id
              const methodColor =
                ep.method === "GET"
                  ? "text-sky-500 bg-sky-500/10 border-sky-500/30"
                  : ep.method === "POST"
                  ? "text-primary bg-primary/10 border-primary/30"
                  : ep.method === "PUT"
                  ? "text-amber-500 bg-amber-500/10 border-amber-500/30"
                  : "text-rose-500 bg-rose-500/10 border-rose-500/30"

              return (
                <div
                  key={ep.id}
                  onClick={() => setSelectedEndpoint(ep)}
                  className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? "border-primary/50 bg-primary/10 shadow-sm"
                      : "border-border/60 bg-card hover:border-border hover:bg-muted/30"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground truncate">{ep.title}</div>
                    <div className="text-[10px] font-mono text-muted-foreground truncate">{ep.path}</div>
                  </div>
                  <Badge variant="outline" className={`text-[10px] font-mono font-bold px-1.5 py-0.5 border ${methodColor}`}>
                    {ep.method}
                  </Badge>
                </div>
              )
            })}
          </div>
        </div>

        {/* Right Column: Endpoint Documentation & Live Sandbox (8 Cols) */}
        <div className="lg:col-span-8 space-y-5">
          {/* Header Card for Selected Endpoint */}
          <Card className="border-border/60 shadow-sm">
            <CardHeader className="py-4 px-5 border-b border-border/40 bg-muted/20">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Badge
                    className={`font-mono font-extrabold text-xs px-2.5 py-1 ${
                      selectedEndpoint.method === "GET"
                        ? "bg-sky-500 text-white"
                        : selectedEndpoint.method === "POST"
                        ? "bg-primary text-white"
                        : selectedEndpoint.method === "PUT"
                        ? "bg-amber-500 text-black"
                        : "bg-rose-500 text-white"
                    }`}
                  >
                    {selectedEndpoint.method}
                  </Badge>
                  <CardTitle className="text-base font-bold text-foreground">
                    {selectedEndpoint.title}
                  </CardTitle>
                </div>
                <Badge variant="outline" className="text-[10px] text-muted-foreground self-start sm:self-auto">
                  {selectedEndpoint.category}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                {selectedEndpoint.description}
              </p>

              {/* Full Request URL Bar */}
              <div className="flex items-center justify-between gap-2 mt-3 p-2.5 rounded-lg bg-background border border-border/60 font-mono text-xs text-foreground">
                <span className="truncate">{fullUrl}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2 text-xs shrink-0 gap-1"
                  onClick={() => copyText(fullUrl, "Endpoint URL")}
                >
                  {copiedSection === "Endpoint URL" ? <Check className="w-3.5 h-3.5 text-primary" /> : <Copy className="w-3.5 h-3.5" />}
                  Copy
                </Button>
              </div>
            </CardHeader>

            <CardContent className="p-5 space-y-5">
              {/* Multi-Language Snippets Generator */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-foreground flex items-center gap-1.5">
                    <Code2 className="w-3.5 h-3.5 text-primary" /> Code Snippet
                  </span>
                  <div className="flex items-center gap-1 bg-muted/40 p-0.5 rounded-lg border border-border/60">
                    {(["curl", "node", "python", "php"] as const).map((lang) => (
                      <button
                        key={lang}
                        onClick={() => setActiveSnippetLang(lang)}
                        className={`text-[10px] font-mono px-2 py-0.5 rounded capitalize transition-colors ${
                          activeSnippetLang === lang
                            ? "bg-primary text-primary-foreground font-semibold"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {lang === "node" ? "Node.js" : lang}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Snippet Display */}
                <div className="relative group">
                  <pre className="p-3.5 rounded-xl bg-slate-950 text-sky-400 font-mono text-xs overflow-x-auto border border-border/40 max-h-56 leading-relaxed">
                    {activeSnippetLang === "curl" && generateCurl()}
                    {activeSnippetLang === "node" && generateNode()}
                    {activeSnippetLang === "python" && generatePython()}
                    {activeSnippetLang === "php" && generatePhp()}
                  </pre>
                  <Button
                    size="sm"
                    variant="outline"
                    className="absolute top-2 right-2 h-7 px-2 text-xs bg-slate-900/80 border-slate-700 text-slate-200 hover:bg-slate-800 gap-1 opacity-90 group-hover:opacity-100"
                    onClick={() => {
                      const text =
                        activeSnippetLang === "curl"
                          ? generateCurl()
                          : activeSnippetLang === "node"
                          ? generateNode()
                          : activeSnippetLang === "python"
                          ? generatePython()
                          : generatePhp()
                      copyText(text, `${activeSnippetLang} Snippet`)
                    }}
                  >
                    {copiedSection === `${activeSnippetLang} Snippet` ? (
                      <Check className="w-3.5 h-3.5 text-primary" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    Copy
                  </Button>
                </div>
              </div>

              {/* Interactive Live Sandbox Runner */}
              <div className="p-4 rounded-xl border border-primary/30 bg-primary/[0.02] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-primary" />
                    <h4 className="font-bold text-xs text-foreground uppercase tracking-wider font-mono">
                      Live API Runner Sandbox
                    </h4>
                  </div>
                  <Button
                    size="sm"
                    onClick={executeApiRequest}
                    disabled={running}
                    className="font-semibold shadow-sm gap-1.5 self-start sm:self-auto"
                  >
                    {running ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    {running ? "Sending Request..." : "Send Request"}
                  </Button>
                </div>

                {/* Request Body Input if POST/PUT */}
                {selectedEndpoint.method !== "GET" && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground font-mono">
                      <span>Request Payload (JSON Body):</span>
                      <span className="text-[10px] text-primary">Editable</span>
                    </div>
                    <textarea
                      value={requestBodyInput}
                      onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setRequestBodyInput(e.target.value)}
                      rows={5}
                      className="w-full rounded-md font-mono text-xs bg-background border border-border/60 p-2.5 leading-relaxed focus:outline-none focus:border-primary"
                      placeholder="{\n  // Request payload json\n}"
                    />
                  </div>
                )}

                {/* Live Response Panel */}
                {(executionResult !== null || running) && (
                  <div className="space-y-2 pt-2 border-t border-border/40">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold font-mono text-foreground flex items-center gap-2">
                        Response:
                        {httpStatus && (
                          <Badge
                            className={`font-mono text-[10px] ${
                              httpStatus >= 200 && httpStatus < 300
                                ? "bg-primary text-white"
                                : "bg-rose-500 text-white"
                            }`}
                          >
                            {httpStatus} {httpStatus === 200 ? "OK" : "Error"}
                          </Badge>
                        )}
                        {latencyMs !== null && (
                          <span className="text-[11px] font-mono text-muted-foreground flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>{latencyMs}ms</span>
                          </span>
                        )}
                      </span>
                      {executionResult && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px] gap-1"
                          onClick={() => copyText(JSON.stringify(executionResult, null, 2), "Response JSON")}
                        >
                          {copiedSection === "Response JSON" ? (
                            <Check className="w-3 h-3 text-primary" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          Copy JSON
                        </Button>
                      )}
                    </div>

                    <pre className="p-3.5 rounded-xl bg-slate-950 text-emerald-400 font-mono text-xs overflow-x-auto border border-border/40 max-h-64 leading-relaxed">
                      {running
                        ? "// Waiting for server response..."
                        : JSON.stringify(executionResult, null, 2)}
                    </pre>
                  </div>
                )}

                {/* Sample Response Preview if no run yet */}
                {!executionResult && !running && selectedEndpoint.responseSample && (
                  <div className="space-y-1.5 pt-2 border-t border-border/40">
                    <span className="text-[11px] font-mono text-muted-foreground block">
                      Sample Expected Response Schema:
                    </span>
                    <pre className="p-3.5 rounded-xl bg-slate-950 text-emerald-400/80 font-mono text-xs overflow-x-auto border border-border/40 max-h-48 leading-relaxed">
                      {JSON.stringify(selectedEndpoint.responseSample, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
