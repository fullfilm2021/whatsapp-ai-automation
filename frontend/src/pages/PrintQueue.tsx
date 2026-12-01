import { useState, useEffect } from "react"
import {
  Printer,
  FileText,
  Clock,
  CheckCircle2,
  AlertCircle,
  XCircle,
  Trash2,
  Plus,
  Search,
  RefreshCw,
  Phone,
  ExternalLink,
  Check,
  Copy,
  Layers,
  FileUp,
  X,
  CheckCheck,
} from "lucide-react"
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { toast } from "sonner"
import { modalConfirm, modalAlert } from "@/components/ui/modal-alert"

interface PrintOrderItem {
  order_id: string
  id?: string
  phone_number: string
  original_name?: string
  file_name?: string
  file_size?: number
  file_size_formatted?: string
  mime_type?: string
  public_url?: string
  file_url?: string
  status: "PENDING" | "PRINTED" | "COMPLETED" | "CANCELLED" | string
  notes?: string
  created_at: string
}

export function PrintQueue() {
  const [orders, setOrders] = useState<PrintOrderItem[]>([])
  const [stats, setStats] = useState({
    pending: 0,
    printed: 0,
    completed: 0,
    total: 0,
  })
  const [loading, setLoading] = useState(false)
  const [currentFilter, setCurrentFilter] = useState<string>("ALL")
  const [searchQuery, setSearchQuery] = useState("")

  // Bulk Selection
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([])

  // Manual Order Modal
  const [showAddModal, setShowAddModal] = useState(false)
  const [modalPhone, setModalPhone] = useState("")
  const [modalFileName, setModalFileName] = useState("")
  const [modalNotes, setModalNotes] = useState("")
  const [selectedFileBase64, setSelectedFileBase64] = useState<string | null>(null)
  const [selectedFileMime, setSelectedFileMime] = useState<string | null>(null)
  const [submittingOrder, setSubmittingOrder] = useState(false)

  // Copy Feedback
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null)

  useEffect(() => {
    loadStats()
    loadOrders()
  }, [currentFilter])

  const loadStats = async () => {
    try {
      const res = await api.get("/print-orders/stats")
      const d = res.data?.data || res.data || {}
      setStats({
        pending: d.pending || 0,
        printed: d.printed || 0,
        completed: d.completed || 0,
        total: d.total || 0,
      })
    } catch (e) {}
  }

  const loadOrders = async () => {
    setLoading(true)
    try {
      const query = currentFilter !== "ALL" ? `?status=${currentFilter}` : ""
      const res = await api.get(`/print-orders${query}`)
      const list = res.data?.data || res.data?.orders || res.data || []
      setOrders(Array.isArray(list) ? list : [])
      setSelectedOrderIds([])
    } catch (err: any) {
      toast.error("Failed to load print orders")
    } finally {
      setLoading(false)
    }
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    setModalFileName(file.name)
    setSelectedFileMime(file.type || "application/octet-stream")

    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      // Extract base64 part
      const base64 = result.includes(",") ? result.split(",")[1] : result
      setSelectedFileBase64(base64)
    }
    reader.readAsDataURL(file)
  }

  const handleAddManualOrder = async (e: React.FormEvent) => {
    e.preventDefault()
    const cleanPhone = modalPhone.replace(/\D/g, "")
    if (!cleanPhone || cleanPhone.length < 6) {
      toast.error("Please enter a valid phone number")
      return
    }
    if (!modalFileName.trim()) {
      toast.error("Please enter a document file name")
      return
    }

    setSubmittingOrder(true)
    try {
      await api.post("/print-orders", {
        phoneNumber: cleanPhone,
        fileName: modalFileName.trim(),
        notes: modalNotes.trim(),
        fileBase64: selectedFileBase64,
        mimeType: selectedFileMime,
      })
      toast.success("Manual print order created successfully!")
      setShowAddModal(false)
      setModalPhone("")
      setModalFileName("")
      setModalNotes("")
      setSelectedFileBase64(null)
      setSelectedFileMime(null)
      loadOrders()
      loadStats()
    } catch (err: any) {
      toast.error(err.message || "Failed to create print order")
    } finally {
      setSubmittingOrder(false)
    }
  }

  const updateOrderStatus = async (orderId: string, status: string) => {
    try {
      await api.put(`/print-orders/${encodeURIComponent(orderId)}/status`, { status })
      toast.success(`Order #${orderId} marked as ${status}`)
      loadOrders()
      loadStats()
    } catch (err: any) {
      toast.error(err.message || "Failed to update status")
    }
  }

  const deleteOrder = async (orderId: string) => {
    const confirmed = await modalConfirm({
      title: "Delete Print Order",
      message: `Are you sure you want to permanently delete print order #${orderId}?`,
      type: "danger",
      confirmText: "Delete Order",
    })
    if (!confirmed) return
    try {
      await api.delete(`/print-orders/${encodeURIComponent(orderId)}`)
      toast.success(`Order #${orderId} deleted`)
      loadOrders()
      loadStats()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete order")
    }
  }

  // Bulk Actions
  const toggleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedOrderIds(filteredOrders.map((o) => o.order_id || String(o.id)))
    } else {
      setSelectedOrderIds([])
    }
  }

  const toggleSelectOrder = (id: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  const handleBulkStatus = async (status: string) => {
    if (selectedOrderIds.length === 0) return
    try {
      await Promise.all(
        selectedOrderIds.map((id) =>
          api.put(`/print-orders/${encodeURIComponent(id)}/status`, { status })
        )
      )
      toast.success(`Updated ${selectedOrderIds.length} order(s) to ${status}`)
      loadOrders()
      loadStats()
    } catch (err: any) {
      toast.error("Bulk update failed: " + err.message)
    }
  }

  const handleBulkDelete = async () => {
    if (selectedOrderIds.length === 0) return
    const confirmed = await modalConfirm({
      title: "Delete Selected Orders",
      message: `Are you sure you want to permanently delete ${selectedOrderIds.length} print order(s)? This action cannot be undone.`,
      type: "danger",
      confirmText: "Delete All",
    })
    if (!confirmed) return
    try {
      await Promise.all(
        selectedOrderIds.map((id) =>
          api.delete(`/print-orders/${encodeURIComponent(id)}`)
        )
      )
      toast.success(`Deleted ${selectedOrderIds.length} print order(s)`)
      loadOrders()
      loadStats()
    } catch (err: any) {
      toast.error("Bulk delete failed: " + err.message)
    }
  }

  const copyPhone = (phone: string) => {
    navigator.clipboard.writeText(phone)
    setCopiedPhone(phone)
    toast.success(`Copied +${phone}`)
    setTimeout(() => setCopiedPhone(null), 2000)
  }

  // Filtered list by search
  const filteredOrders = orders.filter((ord) => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return true
    const idMatch = (ord.order_id || String(ord.id) || "").toLowerCase().includes(q)
    const phoneMatch = (ord.phone_number || "").includes(q)
    const nameMatch = (ord.original_name || ord.file_name || "").toLowerCase().includes(q)
    const notesMatch = (ord.notes || "").toLowerCase().includes(q)
    return idMatch || phoneMatch || nameMatch || notesMatch
  })

  const isAllSelected =
    filteredOrders.length > 0 && selectedOrderIds.length === filteredOrders.length

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground flex items-center gap-2">
            <Printer className="w-6 h-6 text-amber-500" /> WhatsApp Print Queue
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Pre-submitted document print orders received from WhatsApp customers ready for physical print out.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            onClick={() => setShowAddModal(true)}
            className="font-semibold rounded-full gap-1.5 shadow-sm text-xs"
          >
            <Plus className="w-4 h-4" /> Add Manual Order
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              loadStats()
              loadOrders()
            }}
            disabled={loading}
            className="rounded-full gap-1.5 text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
      </div>

      {/* KPI Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Pending Orders
            </span>
            <div className="text-2xl font-extrabold text-amber-500 mt-1">{stats.pending}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 flex items-center justify-center border border-amber-500/20">
            <Clock className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Printed (Ready)
            </span>
            <div className="text-2xl font-extrabold text-sky-500 mt-1">{stats.printed}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/10 text-sky-500 flex items-center justify-center border border-sky-500/20">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Completed
            </span>
            <div className="text-2xl font-extrabold text-primary mt-1">{stats.completed}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center border border-primary/20">
            <CheckCheck className="w-5 h-5" />
          </div>
        </Card>

        <Card className="border-border/60 shadow-sm p-4 flex items-center justify-between bg-card">
          <div>
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Total Documents
            </span>
            <div className="text-2xl font-extrabold text-foreground mt-1">{stats.total}</div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-muted text-muted-foreground flex items-center justify-center border border-border/60">
            <Layers className="w-5 h-5" />
          </div>
        </Card>
      </div>

      {/* Filter Tabs & Search Controls */}
      <Card className="border-border/60 shadow-sm p-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          {/* Segmented Filter Pills */}
          <div className="flex items-center gap-1 bg-muted/40 p-1 rounded-lg border border-border/60 w-full sm:w-auto overflow-x-auto">
            {["ALL", "PENDING", "PRINTED", "COMPLETED"].map((st) => (
              <button
                key={st}
                onClick={() => setCurrentFilter(st)}
                className={`text-xs px-3 py-1 rounded-md transition-all font-semibold capitalize whitespace-nowrap ${
                  currentFilter === st
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {st.toLowerCase()}
              </button>
            ))}
          </div>

          {/* Search Box */}
          <div className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search phone, file, order #..."
              className="pl-9 h-8 text-xs bg-background"
            />
          </div>
        </div>

        {/* Bulk Action Bar (Visible when >= 1 item checked) */}
        {selectedOrderIds.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-border/40 bg-primary/5 p-2 rounded-lg">
            <div className="flex items-center gap-2">
              <Badge className="bg-primary text-primary-foreground text-xs font-bold px-2 py-0.5">
                {selectedOrderIds.length} Selected
              </Badge>
              <span className="text-xs text-muted-foreground">Bulk operations:</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleBulkStatus("PRINTED")}
                className="h-7 text-xs border-sky-500/40 text-sky-500 hover:bg-sky-500/10 gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Mark Printed
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleBulkStatus("COMPLETED")}
                className="h-7 text-xs border-primary/40 text-primary hover:bg-primary/10 gap-1"
              >
                <CheckCheck className="w-3.5 h-3.5" /> Mark Completed
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={handleBulkDelete}
                className="h-7 text-xs border-rose-500/40 text-rose-500 hover:bg-rose-500/10 gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Orders Table */}
      <Card className="border-border/60 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/30 border-b border-border/40 text-muted-foreground font-semibold">
              <tr>
                <th className="py-2.5 px-4 w-10">
                  <input
                    type="checkbox"
                    checked={isAllSelected}
                    onChange={(e) => toggleSelectAll(e.target.checked)}
                    className="w-4 h-4 rounded text-primary focus:ring-primary accent-primary"
                  />
                </th>
                <th className="py-2.5 px-4">Order ID</th>
                <th className="py-2.5 px-4">Customer Phone</th>
                <th className="py-2.5 px-4">Document File</th>
                <th className="py-2.5 px-4">Notes</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-muted-foreground">
                    <RefreshCw className="w-5 h-5 animate-spin inline mr-2 text-primary" />
                    Loading print orders...
                  </td>
                </tr>
              ) : filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-muted-foreground">
                    {searchQuery
                      ? `No print orders match "${searchQuery}".`
                      : `No print orders found for status "${currentFilter}".`}
                  </td>
                </tr>
              ) : (
                filteredOrders.map((ord) => {
                  const id = ord.order_id || String(ord.id)
                  const isChecked = selectedOrderIds.includes(id)
                  const fileName = ord.original_name || ord.file_name || "Document"
                  const isPdf = /\.pdf$/i.test(fileName)
                  const st = String(ord.status).toUpperCase()
                  const fileUrl = ord.public_url || ord.file_url

                  return (
                    <tr key={id} className="hover:bg-muted/20 transition-colors">
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectOrder(id)}
                          className="w-4 h-4 rounded text-primary focus:ring-primary accent-primary"
                        />
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-foreground">
                        #{id.substring(0, 8)}
                      </td>
                      <td className="py-3 px-4 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-primary">+{ord.phone_number}</span>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                            onClick={() => copyPhone(ord.phone_number)}
                            title="Copy Phone"
                          >
                            {copiedPhone === ord.phone_number ? (
                              <Check className="w-3 h-3 text-primary" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </Button>
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                              isPdf
                                ? "bg-rose-500/10 text-rose-500 border-rose-500/30"
                                : "bg-sky-500/10 text-sky-500 border-sky-500/30"
                            }`}
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0 max-w-[200px]">
                            <div className="font-semibold text-foreground truncate" title={fileName}>
                              {fileName}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {ord.file_size_formatted || "WhatsApp Attachment"}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-muted-foreground max-w-[180px] truncate" title={ord.notes}>
                        {ord.notes || <span className="italic text-muted-foreground/60">No notes</span>}
                      </td>
                      <td className="py-3 px-4">
                        <Badge
                          variant="outline"
                          className={`text-[10px] font-bold px-2 py-0.5 border ${
                            st === "PENDING"
                              ? "text-amber-500 border-amber-500/30 bg-amber-500/10"
                              : st === "PRINTED"
                              ? "text-sky-500 border-sky-500/30 bg-sky-500/10"
                              : st === "COMPLETED"
                              ? "text-primary border-primary/30 bg-primary/10"
                              : "text-muted-foreground border-border/60 bg-muted/20"
                          }`}
                        >
                          {st}
                        </Badge>
                      </td>
                      <td className="py-3 px-4 text-muted-foreground text-[11px] whitespace-nowrap font-mono">
                        {ord.created_at ? new Date(ord.created_at).toLocaleDateString() : "Recent"}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          {fileUrl && (
                            <Button
                              asChild
                              size="sm"
                              variant="outline"
                              className="h-7 w-7 p-0 rounded-full border-primary/40 text-primary hover:bg-primary/10"
                              title="Print / Open Document"
                            >
                              <a href={fileUrl} target="_blank" rel="noopener noreferrer">
                                <Printer className="w-3.5 h-3.5" />
                              </a>
                            </Button>
                          )}

                          {st === "PENDING" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 w-7 p-0 rounded-full border-sky-500/40 text-sky-500 hover:bg-sky-500/10"
                              onClick={() => updateOrderStatus(id, "PRINTED")}
                              title="Mark as Printed"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </Button>
                          )}

                          {st !== "COMPLETED" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 w-7 p-0 rounded-full border-primary/40 text-primary hover:bg-primary/10"
                              onClick={() => updateOrderStatus(id, "COMPLETED")}
                              title="Complete Order"
                            >
                              <CheckCheck className="w-3.5 h-3.5" />
                            </Button>
                          )}

                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 w-7 p-0 rounded-full text-rose-500 hover:bg-rose-500/10"
                            onClick={() => deleteOrder(id)}
                            title="Delete Order"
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

      {/* Manual Order Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl w-full max-w-md shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            <div className="p-4 border-b border-border flex items-center justify-between bg-muted/20">
              <h3 className="font-bold text-sm text-foreground flex items-center gap-2">
                <Printer className="w-4 h-4 text-primary" /> Add Manual Print Order
              </h3>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0 rounded-full"
                onClick={() => setShowAddModal(false)}
              >
                <X className="w-4 h-4" />
              </Button>
            </div>

            <form onSubmit={handleAddManualOrder} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Customer Phone Number</label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    type="tel"
                    value={modalPhone}
                    onChange={(e) => setModalPhone(e.target.value)}
                    placeholder="e.g. 919876543210"
                    className="pl-9 text-xs font-mono"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Document File Name</label>
                <Input
                  value={modalFileName}
                  onChange={(e) => setModalFileName(e.target.value)}
                  placeholder="e.g. Aadhar_Card.pdf"
                  className="text-xs"
                  required
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Attach Document File (Optional)</label>
                <Input
                  type="file"
                  onChange={handleFileChange}
                  accept=".pdf,.png,.jpg,.jpeg,.doc,.docx"
                  className="text-xs file:bg-primary/10 file:text-primary file:border-0 file:rounded-md file:px-2 file:py-1 file:mr-2 file:font-semibold"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-foreground">Printing Instructions / Notes</label>
                <Input
                  value={modalNotes}
                  onChange={(e) => setModalNotes(e.target.value)}
                  placeholder="e.g. 2 copies, Color print, Both sides"
                  className="text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/40">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAddModal(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={submittingOrder}
                  size="sm"
                  className="bg-primary text-primary-foreground font-semibold"
                >
                  {submittingOrder ? "Creating Order..." : "Create Print Order"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
