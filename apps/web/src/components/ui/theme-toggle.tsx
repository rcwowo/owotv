import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { Monitor, Moon, Sun } from 'lucide-react'
import * as React from 'react'

const OPTIONS = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const satisfies {
  value: ThemePreference
  label: string
  icon: typeof Sun
}[]

export function ThemeToggle({ className }: { className?: string }) {
  const [preference, setPreference] = React.useState<ThemePreference>('system')

  React.useEffect(() => {
    setPreference(window.owoTheme?.get() ?? 'system')
  }, [])

  const choose = (value: string) => {
    const next = value as ThemePreference
    window.owoTheme?.set(next)
    setPreference(next)
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            'header-theme-trigger border-border/60 bg-secondary/40 text-muted-foreground relative size-9 shrink-0 rounded-lg border p-0 shadow-none',
            'hover:bg-secondary/60 hover:text-foreground data-[state=open]:bg-secondary/60 data-[state=open]:text-foreground focus-visible:ring-1',
            className,
          )}
          title="Theme"
        >
          {/* Icons follow the applied theme through CSS, so they are right before hydration. */}
          <Sun className="size-4 transition-transform duration-300 dark:scale-0 dark:-rotate-90" />
          <Moon className="absolute size-4 scale-0 rotate-90 transition-transform duration-300 dark:scale-100 dark:rotate-0" />
          <span className="sr-only">Change theme</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="border-border/60 bg-popover/95 min-w-36 rounded-lg p-1 shadow-md backdrop-blur-xl"
      >
        <DropdownMenuRadioGroup value={preference} onValueChange={choose}>
          {OPTIONS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              className="text-muted-foreground focus:bg-secondary/50 focus:text-foreground data-[state=checked]:text-foreground cursor-pointer gap-2 rounded-md py-2"
            >
              <Icon className="size-4" />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
