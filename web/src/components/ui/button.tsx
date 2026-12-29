/*
Copyright (C) 2023-2026 SuperMind

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

*/
import { Button as ButtonPrimitive } from '@base-ui/react/button'
import { cva, type VariantProps } from 'class-variance-authority'
import { Children, isValidElement, type ReactNode } from 'react'

import { cn } from '@/lib/utils'

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-ui font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-(--motion-feedback) select-none focus-ring disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        // Menus measure their anchor while the trigger is still pressed.
        default:
          'bg-primary text-primary-foreground hover:bg-primary/90 hover:glow-brand active:not-aria-[haspopup=menu]:scale-[0.98]',
        outline:
          'border-border-strong bg-transparent hover:bg-accent hover:text-foreground aria-expanded:bg-accent',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-accent aria-expanded:bg-accent',
        ghost:
          'hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground',
        destructive:
          'border-destructive-border bg-destructive-subtle text-destructive hover:bg-destructive/20',
        link: 'h-auto px-0 text-signal underline-offset-4 hover:underline',
      },
      size: {
        default:
          'h-8 gap-1.5 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5',
        xs: "h-6 gap-1 rounded-sm px-2 text-xs in-data-[slot=button-group]:rounded-md has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 px-2.5 text-xs has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-10 gap-2 px-4 text-sm has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3',
        icon: 'size-8',
        'icon-xs':
          "size-6 rounded-sm in-data-[slot=button-group]:rounded-md [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-7',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
)

function isNativeButtonRender(render: ButtonPrimitive.Props['render']) {
  if (!render || !isValidElement(render)) {
    return true
  }

  return render.type === 'button'
}

// A flex item's line box is centred, not its letters: browsers round the
// font's ascent and descent to whole pixels, so Geist's capitals sit up to
// 1.5px above the middle of a 28px button at 110% zoom. Trimming the label to
// its cap height and alphabetic baseline puts the capitals in the middle; the
// margins give back the trimmed space so the label still takes one line
// height. Browsers without `text-box` keep today's line box.
const labelClassName =
  '[text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:my-[calc((1lh-1cap)/2)]'

function isText(node: ReactNode): node is string | number {
  return typeof node === 'string' || typeof node === 'number'
}

// Wraps each run of text children, such as `Delete (`, `3` and `)`, in one
// label span. Icons and caller elements stay as they are; whitespace between
// them is left alone so it does not become an extra flex gap. The children
// always come back as the same keyed list, and a label is keyed by its place
// among the runs, so toggling an icon or the text remounts nothing else.
function wrapLabelText(children: ReactNode): ReactNode[] {
  const wrapped: ReactNode[] = []
  let run: Array<string | number> = []
  let runCount = 0
  const closeRun = () => {
    if (run.length === 0) return
    const text = run.join('')
    run = []
    if (!text.trim()) {
      wrapped.push(text)
      return
    }
    wrapped.push(
      <span
        key={`label-${runCount}`}
        data-slot='button-label'
        className={labelClassName}
      >
        {text}
      </span>
    )
    runCount += 1
  }

  for (const part of Children.toArray(children)) {
    if (isText(part)) {
      run.push(part)
    } else {
      closeRun()
      wrapped.push(part)
    }
  }
  closeRun()

  return wrapped
}

function Button({
  className,
  variant = 'default',
  size = 'default',
  nativeButton,
  render,
  children,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot='button'
      className={cn(buttonVariants({ variant, size, className }))}
      nativeButton={nativeButton ?? isNativeButtonRender(render)}
      render={render}
      {...props}
    >
      {wrapLabelText(children)}
    </ButtonPrimitive>
  )
}

export { Button, buttonVariants }
