import { useState, useEffect } from "react"

export const APP_VERSION = "v2.7.1"
export const BUILD_DATE = "2026-11-30"
export const APP_NAME = "WA Platform"

// Global memory cache so fetch only executes once per session
let cachedVersion = APP_VERSION

/**
 * Custom React hook to dynamically resolve the latest platform version
 * directly from changelog.json, falling back to static APP_VERSION.
 */
export function useAppVersion(): string {
  const [version, setVersion] = useState<string>(cachedVersion)

  useEffect(() => {
    // If cache was already updated, keep current value
    if (cachedVersion !== APP_VERSION) {
      setVersion(cachedVersion)
      return
    }

    let isMounted = true
    const fetchChangelogVersion = async () => {
      const candidates = ["/changelog.json", "/v2/changelog.json", "/public/changelog.json"]
      for (const url of candidates) {
        try {
          const res = await fetch(url)
          if (res.ok) {
            const data = await res.json()
            if (Array.isArray(data) && data[0]?.version) {
              const latestVer = data[0].version
              cachedVersion = latestVer
              if (isMounted) {
                setVersion(latestVer)
              }
              return
            }
          }
        } catch {
          // try next candidate
        }
      }
    }

    fetchChangelogVersion()

    return () => {
      isMounted = false
    }
  }, [])

  return version
}
