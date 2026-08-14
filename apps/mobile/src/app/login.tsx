// import { useLocalSearchParams } from "expo-router";
// import { LoginForm } from "@/components/auth/login-form";

// // Sama seperti versi web: jangan pernah bounce ke URL absolut — `next` datang
// // dari luar (invite link), jadi kalau tidak divalidasi ini jadi open redirect.
// function safeNext(next: string | undefined): string | null {
//   if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
//   return next;
// }

// export default function LoginPage() {
//   const { auth_error, next } = useLocalSearchParams<{ auth_error?: string; next?: string }>();

//   // googleEnv() di web jalan di server (server component). Di Expo tidak ada
//   // server component — kalau kamu butuh info ini datang dari server, ambil
//   // lewat endpoint (mis. GET /api/auth/config) saat mount, atau expose env
//   // publik lewat app.json `extra` kalau memang aman untuk di-embed di client.
//   // Untuk sekarang saya hardcode true — GANTI sesuai kebutuhan kamu.
//   const googleEnabled = true; // TODO: ambil dari server atau app config

//   return (
//     <LoginForm
//       googleEnabled={googleEnabled}
//       authError={typeof auth_error === "string" ? auth_error : null}
//       next={safeNext(typeof next === "string" ? next : undefined)}
//     />
//   );
// }