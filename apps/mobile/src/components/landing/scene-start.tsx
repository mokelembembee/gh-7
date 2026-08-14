import { Pressable, Text, View } from "react-native";
import { ChefHat, ArrowRight } from "@/lib/icons";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function StartScene() {
    return (
        <View className="flex-1 items-center justify-center gap-7 px-6">
            <View className="size-20 items-center justify-center rounded-3xl bg-amber-500">
                <ChefHat size={40} color="white" />
            </View>

            <View className="items-center gap-2">
                <Text className="text-center text-2xl font-semibold tracking-tight text-zinc-900">
                    Ready when you are.
                </Text>
                <Text className="text-center text-sm leading-relaxed text-zinc-500">
                    Make a group, pool what&rsquo;s left in your fridges, and cook together.
                </Text>
            </View>

            <View className="w-full gap-3">
                {/* Sengaja belum diarahkan ke mana pun — tinggal UI dulu.
            TODO: ganti onPress jadi router.push("/login") begitu route login
            sudah siap ditest end-to-end. */}
                <Pressable
                    onPress={() => { }}
                    className={cn(
                        buttonVariants({ size: "lg" }),
                        "w-full gap-2 bg-amber-500 active:bg-amber-600",
                    )}
                >
                    <Text className="text-base font-medium text-white">Start cooking</Text>
                    <ArrowRight size={16} color="white" />
                </Pressable>
                <Text className="text-center text-xs text-zinc-400">
                    Sign in with a username or your Google account.
                </Text>
            </View>
        </View>
    );
}