import { useState, useEffect } from "react"
import {
  FileCode,
  Plus,
  Copy,
  Check,
  Trash2,
  Search,
  RefreshCw,
  Sparkles,
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm } from "@/components/ui/modal-alert"

interface TemplateItem {
  id: string | number
  name: string
  content: string
  created_at?: string
}

export function Templates() {
  const [templates, setTemplates] = useState<TemplateItem[]>([])
  const [loading, setLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [templateName, setTemplateName] = useState("")
  const [templateContent, setTemplateContent] = useState("")
  const [creating, setCreating] = useState(false)
  const [copiedId, setCopiedId] = useState<string | number | null>(null)

  useEffect(() => {
    fetchTemplates()
  }, [])

  const fetchTemplates = async () => {
    setLoading(true)
    try {
      const res = await api.get("/templates")
      const list = res.data?.data || res.data || []
      setTemplates(Array.isArray(list) ? list : [])
    } catch (err: any) {
      toast.error("Failed to load message templates")
    } finally {
      setLoading(false)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!templateName.trim() || !templateContent.trim()) return

    setCreating(true)
    try {
      await api.post("/templates", {
        name: templateName.trim(),
        content: templateContent.trim(),
      })
      toast.success("Template saved successfully!")
      setShowCreateModal(false)
      setTemplateName("")
      setTemplateContent("")
      fetchTemplates()
    } catch (err: any) {
      toast.error(err.message || "Failed to create template")
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async (id: string | number) => {
    const confirmed = await modalConfirm({
      title: "Delete Message Template",
      message: "Are you sure you want to delete this message template?",
      type: "danger",
      confirmText: "Delete Template",
    })
    if (!confirmed) return
    try {
      await api.delete(`/templates/${id}`)
      toast.success("Template deleted")
      fetchTemplates()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete template")
    }
  }

  const copyTemplate = (t: TemplateItem) => {
    navigator.clipboard.writeText(t.content)
    setCopiedId(t.id)
    toast.success("Template text copied!")
    setTimeout(() => setCopiedId(null), 2500)
  }

  const filteredTemplates = templates.filter(
    (t) =>
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.content.toLowerCase().includes(searchQuery.toLowerCase())
  )

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <FileCode className="w-5 h-5 text-primary" />
            Message Templates
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Store standardized quick responses, greetings, invoice follow-ups, and business intros.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={fetchTemplates} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          <Button size="sm" onClick={() => setShowCreateModal(true)}>
            <Plus className="w-4 h-4 mr-1.5" />
            New Template
          </Button>
        </div>
      </div>

      {/* Search Input */}
      <div className="relative max-w-sm">
        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
        <Input
          placeholder="Search templates by name or content..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="h-8 pl-8 text-xs"
        />
      </div>

      {/* Grid of Templates */}
      {loading && templates.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-primary mb-2" />
          <p className="text-xs">Loading templates...</p>
        </div>
      ) : filteredTemplates.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center text-muted-foreground">
            <FileCode className="w-10 h-10 mx-auto opacity-30 mb-2" />
            <p className="text-xs">No templates found. Create one to get started.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTemplates.map((t) => (
            <Card key={t.id} className="flex flex-col justify-between hover:border-primary/40 transition-colors">
              <CardHeader className="py-3 px-4 border-b border-border/40 flex flex-row items-center justify-between">
                <CardTitle className="text-xs font-semibold truncate text-foreground">
                  {t.name}
                </CardTitle>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => copyTemplate(t)}
                    className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"
                    title="Copy template"
                  >
                    {copiedId === t.id ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    onClick={() => handleDelete(t.id)}
                    className="p-1 rounded hover:bg-destructive/10 text-destructive transition-colors"
                    title="Delete template"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </CardHeader>
              <CardContent className="p-4 flex-1">
                <p className="text-xs text-muted-foreground whitespace-pre-wrap font-sans line-clamp-6">
                  {t.content}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <Card className="w-full max-w-md bg-card shadow-2xl border-border animate-in fade-in zoom-in-95">
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <FileCode className="w-4 h-4 text-primary" />
                Create Quick Reply Template
              </CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Template Name *</label>
                  <Input
                    required
                    placeholder="e.g. Welcome Greeting / Bank Details"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Message Content *</label>
                  <textarea
                    required
                    rows={6}
                    placeholder="Type template message content..."
                    value={templateContent}
                    onChange={(e) => setTemplateContent(e.target.value)}
                    className="w-full rounded-md border border-input bg-transparent p-3 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" type="button" onClick={() => setShowCreateModal(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" type="submit" disabled={creating}>
                    {creating ? "Saving..." : "Save Template"}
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
