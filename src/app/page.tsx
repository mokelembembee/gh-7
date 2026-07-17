import { Landing } from "@/components/landing/landing";

// The front door — the pitch, for everyone, signed in or not.
//
// It deliberately does not forward a signed-in cook to /chat. This page is the
// only place the app explains itself, and holding a session is no reason to
// lose the ability to read it. Nothing arrives here needing to be sent onward:
// a finished Google sign-in lands on /chat and a failed one on /login, both
// named at the source (src/server/auth.ts), and the login form picks its own
// landing by role. The way in from here is the scene-start CTA.
export default function HomePage() {
  return <Landing />;
}
