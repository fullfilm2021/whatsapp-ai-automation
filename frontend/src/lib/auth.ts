/**
 * Centralized Client Authentication & Role-Based Access Control Helper
 * Aligned with views/ role-based access logic
 */

export interface AuthUser {
  id?: number | string
  username: string
  role: "admin" | "user" | string
  email?: string
}

export const ADMIN_ONLY_PATHS = [
  "users",
  "office-alerts",
  "settings",
  "ai-analytics",
  "print-queue",
  "chat-memory",
  "banglarbhumi",
]

/**
 * Safely validate whether a JWT token exists, is well-formed, and is not expired
 */
export function isTokenValid(rawToken?: string | null): boolean {
  const token = rawToken !== undefined ? rawToken : (localStorage.getItem("jwt_token") || localStorage.getItem("token"))
  if (!token || typeof token !== "string") return false
  if (token === "undefined" || token === "null" || token.trim() === "") return false

  const parts = token.split(".")
  if (parts.length !== 3) return false

  try {
    const payload = JSON.parse(atob(parts[1]))
    if (!payload || typeof payload !== "object") return false
    // Check expiration timestamp (in seconds)
    if (payload.exp && typeof payload.exp === "number") {
      if (Date.now() / 1000 >= payload.exp) {
        return false // Token is expired!
      }
    }
    return true
  } catch {
    return false
  }
}

/**
 * Universal logout helper - completely clears all auth tokens and state
 */
export function clearAuthAndLogout(redirectUrl: string = "/v2/login"): void {
  try {
    localStorage.removeItem("jwt_token")
    localStorage.removeItem("token")
    localStorage.removeItem("user")
    localStorage.removeItem("api_key")
    localStorage.removeItem("apiKey")
    sessionStorage.clear()
  } catch {}

  if (window.location.pathname !== redirectUrl) {
    window.location.href = redirectUrl
  }
}

/**
 * Get currently authenticated user object from localStorage or decoded JWT
 */
export function getAuthUser(): AuthUser | null {
  const token = localStorage.getItem("jwt_token") || localStorage.getItem("token")
  if (!isTokenValid(token)) {
    return null
  }

  // 1. Try reading parsed user from localStorage
  try {
    const raw = localStorage.getItem("user")
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === "object" && parsed.role) {
        return parsed as AuthUser
      }
    }
  } catch {}

  // 2. Fallback: decode JWT payload
  if (token && token.includes(".")) {
    try {
      const parts = token.split(".")
      if (parts.length >= 2) {
        const payload = JSON.parse(atob(parts[1]))
        if (payload && payload.role) {
          const user: AuthUser = {
            id: payload.id,
            username: payload.username || "User",
            role: payload.role,
            email: payload.email,
          }
          localStorage.setItem("user", JSON.stringify(user))
          return user
        }
      }
    } catch {}
  }

  return null
}

/**
 * Check if the currently logged-in user has Admin privileges
 */
export function isUserAdmin(): boolean {
  const user = getAuthUser()
  return Boolean(user && user.role === "admin")
}
