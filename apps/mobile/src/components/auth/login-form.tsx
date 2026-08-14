// import { useCallback, useEffect, useState } from "react";
// import { useRouter } from "expo-router";
// import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
// import * as WebBrowser from "expo-web-browser"; // TODO: install kalau belum
// import { ChefHat, Store } from "@/lib/icons";
// import { Button } from "@/components/ui/button";
// import { apiFetch, postJson } from "@/lib/api";
// import type { SessionUser, UserRole } from "@/server/db";
// import { cn } from "@/lib/utils";

// const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

// const ROLE_OPTIONS: { value: UserRole; label: string; hint: string; Icon: typeof ChefHat }[] = [
//   { value: "client", label: "Client", hint: "Cook, and buy what a shop has spare.", Icon: ChefHat },
//   { value: "tenant", label: "Vendor", hint: "Open a shop and sell your stock.", Icon: Store },
// ];

// const AUTH_ERROR_MESSAGES: Record<string, string> = {
//   google_not_configured: "Google sign-in is not configured on this server.",
//   invalid_oauth_state: "The Google sign-in attempt expired — please try again.",
//   oauth_failed: "Google sign-in failed — please try again.",
//   access_denied: "Google sign-in was cancelled.",
// };

// export function LoginForm({
//   googleEnabled,
//   authError,
//   next = null,
// }: {
//   googleEnabled: boolean;
//   authError: string | null;
//   next?: string | null;
// }) {
//   const router = useRouter();
//   const [mode, setMode] = useState<"signin" | "signup">("signin");
//   const [username, setUsername] = useState("");
//   const [password, setPassword] = useState("");
//   const [role, setRole] = useState<UserRole>("client");
//   const [error, setError] = useState<string | null>(
//     authError ? (AUTH_ERROR_MESSAGES[authError] ?? "Sign-in failed — please try again.") : null,
//   );
//   const [busy, setBusy] = useState(false);

//   const landing = useCallback(
//     (user: SessionUser) => next ?? (user.role === "tenant" ? "/vendor" : "/chat"),
//     [next],
//   );

//   useEffect(() => {
//     let cancelled = false;
//     apiFetch<{ user: SessionUser }>("/api/auth/me")
//       .then((data) => {
//         if (!cancelled) router.replace(landing(data.user) as never);
//       })
//       .catch(() => {});
//     return () => {
//       cancelled = true;
//     };
//   }, [router, landing]);

//   const submit = async () => {
//     if (busy) return;
//     if (!USERNAME_PATTERN.test(username)) {
//       setError("Usernames are 3–32 characters: letters, numbers, underscores.");
//       return;
//     }
//     if (password.length < 8) {
//       setError("Passwords are at least 8 characters.");
//       return;
//     }
//     setBusy(true);
//     setError(null);
//     try {
//       const { user } = await postJson<{ user: SessionUser }>(`/api/auth/${mode}`, {
//         username,
//         password,
//         ...(mode === "signup" ? { role } : {}),
//       });
//       // `transitionTypes` dihapus — konsep View Transition API Next.js, tidak
//       // ada padanan di Expo Router.
//       router.replace(landing(user) as never);
//     } catch (err) {
//       setError(err instanceof Error ? err.message : "Something went wrong.");
//       setBusy(false);
//     }
//   };

//   return (
//     <View className="flex-1 items-center justify-center bg-zinc-100 p-4">
//       <View className="w-full max-w-sm gap-6 rounded-2xl border border-zinc-200 bg-white p-5">
//         <View className="gap-1">
//           <Text className="text-xl font-semibold tracking-tight text-zinc-900">MasAsk</Text>
//           <Text className="text-sm text-zinc-500">
//             Start cooking in next single step. Sign in or create an account to get started.
//           </Text>
//         </View>

//         <View className="gap-4">
//           <View className="gap-1.5">
//             <Text className="text-sm font-medium text-zinc-900">Username</Text>
//             <TextInput
//               className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
//               placeholder="your_username"
//               placeholderTextColor="#a1a1aa"
//               autoCapitalize="none"
//               autoCorrect={false}
//               autoComplete="username"
//               value={username}
//               onChangeText={setUsername}
//             />
//           </View>
//           <View className="gap-1.5">
//             <Text className="text-sm font-medium text-zinc-900">Password</Text>
//             <TextInput
//               className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-900"
//               secureTextEntry
//               placeholder="at least 8 characters"
//               placeholderTextColor="#a1a1aa"
//               autoComplete={mode === "signup" ? "new-password" : "current-password"}
//               value={password}
//               onChangeText={setPassword}
//             />
//           </View>

//           {mode === "signup" ? (
//             <View className="gap-1.5">
//               <Text className="text-sm font-medium text-zinc-900">I am a</Text>
//               <View className="flex-row gap-2 pt-1.5">
//                 {ROLE_OPTIONS.map(({ value, label, hint, Icon }) => {
//                   const selected = role === value;
//                   return (
//                     <Pressable
//                       key={value}
//                       onPress={() => setRole(value)}
//                       className={cn(
//                         "flex-1 gap-1 rounded-lg border p-3",
//                         selected ? "border-zinc-900 bg-zinc-100" : "border-zinc-300 bg-white",
//                       )}
//                     >
//                       <Icon size={16} color="#71717a" />
//                       <Text className="text-sm font-medium text-zinc-900">{label}</Text>
//                       <Text className="text-xs leading-snug text-zinc-500">{hint}</Text>
//                     </Pressable>
//                   );
//                 })}
//               </View>
//               <Text className="text-xs text-zinc-500">
//                 This is fixed once the account exists — it cannot be changed later.
//               </Text>
//             </View>
//           ) : null}

//           {error ? <Text className="text-sm text-red-600">{error}</Text> : null}

//           <Pressable
//             onPress={submit}
//             disabled={busy}
//             className={cn(
//               "w-full items-center rounded-xl bg-zinc-900 py-2.5",
//               busy && "opacity-60",
//             )}
//           >
//             <Text className="text-sm font-medium text-white">
//               {busy ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
//             </Text>
//           </Pressable>
//         </View>

//         {googleEnabled ? (
//           <View className="gap-3">
//             <View className="flex-row items-center gap-3">
//               <View className="h-px flex-1 bg-zinc-200" />
//               <Text className="text-xs text-zinc-500">or</Text>
//               <View className="h-px flex-1 bg-zinc-200" />
//             </View>
//             <Pressable
//               disabled={busy}
//               onPress={async () => {
//                 // TODO: ini WAJIB dites — OAuth callback native butuh deep link
//                 // balik ke app (mis. `masask://auth/callback`), dan backend kamu
//                 // perlu tahu redirect_uri ini beda dari versi web. Jangan
//                 // anggap ini langsung jalan tanpa setup expo-auth-session /
//                 // penyesuaian di endpoint /api/auth/google.
//                 const baseUrl = "https://YOUR_API_BASE"; // ganti sesuai env kamu
//                 const url =
//                   mode === "signup"
//                     ? `${baseUrl}/api/auth/google?role=${role}`
//                     : `${baseUrl}/api/auth/google`;
//                 await WebBrowser.openAuthSessionAsync(url, "masask://auth/callback");
//               }}
//               className={cn(
//                 "w-full items-center rounded-xl border border-zinc-300 py-2.5",
//                 busy && "opacity-60",
//               )}
//             >
//               <Text className="text-sm font-medium text-zinc-900">Continue with Google</Text>
//             </Pressable>
//           </View>
//         ) : null}

//         <View className="flex-row justify-center gap-1">
//           <Text className="text-sm text-zinc-500">
//             {mode === "signin" ? "No account yet?" : "Already have an account?"}
//           </Text>
//           <Pressable
//             onPress={() => {
//               setMode((current) => (current === "signin" ? "signup" : "signin"));
//               setError(null);
//             }}
//           >
//             <Text className="text-sm font-medium text-zinc-900 underline">
//               {mode === "signin" ? "Create one" : "Sign in"}
//             </Text>
//           </Pressable>
//         </View>
//       </View>
//     </View>
//   );
// }