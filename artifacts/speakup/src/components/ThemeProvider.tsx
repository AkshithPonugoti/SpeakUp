import React, { createContext, useContext, useEffect, useState } from "react"

export type Theme = "dark" | "light" | "system"
type ResolvedTheme = Exclude<Theme, "system">

type ThemeProviderProps = {
  children: React.ReactNode
  defaultTheme?: Theme
  storageKey?: string
}

type ThemeProviderState = {
  theme: Theme
  setTheme: (theme: Theme) => void
}

const initialState: ThemeProviderState = {
  theme: "system",
  setTheme: () => null,
}

const ThemeProviderContext = createContext<ThemeProviderState>(initialState)

function isTheme(value: string | null): value is Theme {
  return value === "dark" || value === "light" || value === "system"
}

export function readStoredTheme(
  storage: Pick<Storage, "getItem"> | undefined,
  storageKey: string,
  fallback: Theme,
): Theme {
  try {
    const storedTheme = storage?.getItem(storageKey) ?? null
    return isTheme(storedTheme) ? storedTheme : fallback
  } catch {
    return fallback
  }
}

export function resolveTheme(theme: Theme, prefersDark: boolean): ResolvedTheme {
  return theme === "system" ? (prefersDark ? "dark" : "light") : theme
}

export function applyTheme(
  root: HTMLElement,
  theme: Theme,
  prefersDark: boolean,
) {
  const resolvedTheme = resolveTheme(theme, prefersDark)
  root.classList.remove("light", "dark")
  root.classList.add(resolvedTheme)
  root.style.colorScheme = resolvedTheme
}

export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "vite-ui-theme",
  ...props
}: ThemeProviderProps) {
  const [theme, setTheme] = useState<Theme>(() => {
    if (typeof window === "undefined") return defaultTheme
    try {
      return readStoredTheme(window.localStorage, storageKey, defaultTheme)
    } catch {
      return defaultTheme
    }
  })

  useEffect(() => {
    const root = window.document.documentElement
    const media =
      theme === "system" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : undefined
    const updateTheme = () => applyTheme(root, theme, media?.matches ?? false)

    updateTheme()
    if (!media) return

    media.addEventListener("change", updateTheme)
    return () => media.removeEventListener("change", updateTheme)
  }, [theme])

  const value = {
    theme,
    setTheme: (theme: Theme) => {
      try {
        window.localStorage.setItem(storageKey, theme)
      } catch {
        // The in-memory preference still works when storage is unavailable.
      }
      setTheme(theme)
    },
  }

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  )
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext)

  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider")

  return context
}
