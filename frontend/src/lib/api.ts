/**
 * Centralized API Client for wa-main REST Endpoints
 */

export interface ApiResponse<T = any> {
  success: boolean
  message?: string
  data: T
  error?: string
}

class ApiClient {
  private formatUrl(endpoint: string): string {
    if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) return endpoint
    if (endpoint.startsWith('/api/') || endpoint.startsWith('/api/v1/')) return endpoint
    return endpoint.startsWith('/') ? `/api${endpoint}` : `/api/${endpoint}`
  }

  private getHeaders(): HeadersInit {
    const token = localStorage.getItem('jwt_token') || localStorage.getItem('token')
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }
  }

  async get<T = any>(endpoint: string): Promise<ApiResponse<T>> {
    const res = await fetch(this.formatUrl(endpoint), {
      method: 'GET',
      headers: this.getHeaders(),
    })
    return this.handleResponse<T>(res)
  }

  async post<T = any>(endpoint: string, body?: any): Promise<ApiResponse<T>> {
    const res = await fetch(this.formatUrl(endpoint), {
      method: 'POST',
      headers: this.getHeaders(),
      body: body ? JSON.stringify(body) : undefined,
    })
    return this.handleResponse<T>(res)
  }

  async put<T = any>(endpoint: string, body?: any): Promise<ApiResponse<T>> {
    const res = await fetch(this.formatUrl(endpoint), {
      method: 'PUT',
      headers: this.getHeaders(),
      body: body ? JSON.stringify(body) : undefined,
    })
    return this.handleResponse<T>(res)
  }

  async patch<T = any>(endpoint: string, body?: any): Promise<ApiResponse<T>> {
    const res = await fetch(this.formatUrl(endpoint), {
      method: 'PATCH',
      headers: this.getHeaders(),
      body: body ? JSON.stringify(body) : undefined,
    })
    return this.handleResponse<T>(res)
  }

  async postForm<T = any>(endpoint: string, formData: FormData): Promise<ApiResponse<T>> {
    const token = localStorage.getItem('jwt_token') || localStorage.getItem('token')
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }
    const res = await fetch(this.formatUrl(endpoint), {
      method: 'POST',
      headers,
      body: formData,
    })
    return this.handleResponse<T>(res)
  }

  async delete<T = any>(endpoint: string): Promise<ApiResponse<T>> {
    const res = await fetch(this.formatUrl(endpoint), {
      method: 'DELETE',
      headers: this.getHeaders(),
    })
    return this.handleResponse<T>(res)
  }

  private async handleResponse<T>(res: Response): Promise<ApiResponse<T>> {
    if (res.status === 401) {
      try {
        localStorage.removeItem('jwt_token')
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        localStorage.removeItem('api_key')
        localStorage.removeItem('apiKey')
        sessionStorage.clear()
      } catch {}

      if (!window.location.pathname.includes('/login')) {
        window.location.href = '/v2/login'
      }
    }

    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      throw new Error(data.message || data.error || `HTTP error ${res.status}`)
    }
    return data
  }
}

export const api = new ApiClient()
