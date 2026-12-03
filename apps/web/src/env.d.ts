/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

type ThemePreference = 'light' | 'dark' | 'system'

interface Window {
  /** Set up by the inline theme script in Head.astro. */
  owoTheme?: {
    get(): ThemePreference
    set(preference: ThemePreference): void
  }
}
