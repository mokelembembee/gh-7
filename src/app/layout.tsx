import type { Metadata } from 'next'
import Script from "next/script";
import { Bricolage_Grotesque, Geist_Mono, Plus_Jakarta_Sans } from 'next/font/google'
import { PhoneFrame } from '@/components/phone-frame'
import './globals.css'

// `opsz` is requested so the browser's default `font-optical-sizing: auto` can
// track it off font-size — Bricolage is drawn tighter as it grows, and headings
// here run from 16px to 24px.
const bricolageGrotesque = Bricolage_Grotesque({
  variable: '--font-bricolage-grotesque',
  subsets: ['latin'],
  axes: ['opsz'],
})

const plusJakartaSans = Plus_Jakarta_Sans({
  variable: '--font-plus-jakarta-sans',
  subsets: ['latin'],
})

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
})

export const metadata: Metadata = {
  title: 'MasAsk - Collaborative cooking application',
  description: 'Cook a meals with other users with leftover ingredients.',
}

// The app is mobile-only for now, so the phone frame is the viewport rather
// than decoration around one. `react-device-frameset` only draws the desktop
// half of that: its devices are fixed-pixel (iPhone X is a hard 375x812 screen
// inside a 26px bezel), so below `sm` globals.css strips the frame back to a
// bare `100dvh` screen rather than draw a phone inside the user's phone.
//
// Containment still holds, and the screens depend on it: `.screen` is a
// fixed-height `position: relative` box, so children size to the *frame* and own
// their own scrolling (a chat has to pin its composer to the bottom), never
// `dvh`. `main` flexes rather than `h-full` because the frame puts a status bar
// above it — `h-full` would overflow by exactly that bar's height.
//
// The route slide (template.tsx) leaves all of that alone by construction: it
// animates the browser's *snapshots* of the two pages, which are pseudo-elements
// outside the document, so nothing here has to make room for a screen on its way
// out. `main` still holds exactly one page, sized exactly as before.
//
// Desktop centring is `margin: auto` on the frame (globals.css) rather than
// `items-center`, so a window shorter than the phone's 864px scrolls to reach
// its top instead of clipping it.
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang='en'
      className={`${bricolageGrotesque.variable} ${plusJakartaSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {process.env.NODE_ENV === "development" && (
          <Script
            src="//unpkg.com/react-grab/dist/index.global.js"
            crossOrigin="anonymous"
            strategy="beforeInteractive"
          />
        )}
      </head>
      <body className='h-full bg-zinc-100 sm:flex sm:overflow-auto sm:p-4'>
        <PhoneFrame>
          <main className='flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-white'>
            {children}
          </main>
        </PhoneFrame>
      </body>
    </html>
  )
}