'use client'

import { BatteryFull, Signal, Wifi } from 'lucide-react'
import { DeviceFrameset } from 'react-device-frameset'
import 'react-device-frameset/styles/marvel-devices.min.css'

// The notch is `z-index: 4` against the screen's `3`, so it paints *over* the
// app — a black 210x30 bite out of the top of every page. That is the iOS safe
// area in miniature, so it gets the iOS answer: reserve the strip, and fill it
// with the status bar that would be sitting there anyway.
//
// The numbers are the notch's, and are why this cannot be a rounded guess: it is
// exactly 30px tall and spans x=82..292 of the 375px screen, so the time and the
// icons sit in the 82px gaps either side of it. `px-6` also clears the screen's
// own 40px corner radius, which would otherwise clip the time at this height.
//
// Frame chrome is desktop-only (see globals.css), so this is too — a real phone
// already has a real status bar an inch above it.
function StatusBar() {
  return (
    <div
      aria-hidden
      className='hidden h-[30px] shrink-0 select-none items-center justify-between bg-white px-6 text-[11px] font-semibold text-zinc-900 sm:flex'
    >
      <span className='tabular-nums'>9:41</span>
      <span className='flex items-center gap-1'>
        <Signal className='size-3' strokeWidth={2.5} />
        <Wifi className='size-3' strokeWidth={2.5} />
        <BatteryFull className='size-4' strokeWidth={2} />
      </span>
    </div>
  )
}

// `DeviceFrameset` is `memo()`-wrapped and calls `useMemo`, and the package ships
// no "use client" of its own, so it needs islanding here before the
// server-rendered root layout can mount it.
//
// Never hand this component a `className`: it spreads caller props *after* its
// own `className`, so anything passed here silently replaces the `marvel-device
// iphone-x` classes and the frame vanishes. Layout hooks live on `.marvel-device`
// in globals.css instead.
export function PhoneFrame({ children }: { children: React.ReactNode }) {
  return (
    <DeviceFrameset device='iPhone X'>
      <div className='flex h-full flex-col'>
        <StatusBar />
        {children}
      </div>
    </DeviceFrameset>
  )
}
