import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import Animated, {
    FadeIn,
    FadeInUp,
    useSharedValue,
    useAnimatedStyle,
    withRepeat,
    withDelay,
    withTiming,
    Easing,
} from "react-native-reanimated";
import { ChefHat, Send, Soup } from "@/lib/icons";
import { cn } from "@/lib/utils";

type Speaker = "rina" | "you" | "mas";

type Line = {
    id: string;
    from: Speaker;
    text: string;
    at: number;
    typingFrom?: number;
    recipe?: { title: string; meta: string };
};

const SCRIPT: Line[] = [
    { id: "rina", from: "rina", text: "My fridge is down to carrots and cabbage 😅", at: 500 },
    { id: "you", from: "you", text: "My greens have two days left", at: 1500 },
    {
        id: "mas",
        from: "mas",
        text: "That's plenty. Try this:",
        at: 3400,
        typingFrom: 2300,
        recipe: { title: "Orak Arik Buncis Wortel", meta: "3 servings · 5 of 8 ingredients" },
    },
];

const PEOPLE: Record<Speaker, { name: string; initials: string; className: string }> = {
    rina: { name: "Rina", initials: "R", className: "bg-rose-100" },
    you: { name: "You", initials: "Y", className: "bg-zinc-200" },
    mas: { name: "Si Mas", initials: "M", className: "bg-amber-500" },
};

export function ChatScene({ active }: { active: boolean }) {
    return (
        <View className="flex-1 gap-5 px-5 pt-1">
            <View className="gap-2">
                <Text className="text-2xl font-semibold tracking-tight text-zinc-900">...</Text>
                <Text className="text-sm leading-relaxed text-zinc-500">
                    Fridge down to odds and ends? Pool them with your housemates — Si Mas finds the recipe.
                </Text>
            </View>

            {/* key beda tiap ganti `active` → thread di-remount, jadi chat replay dari 0
          setiap scene ini kelihatan lagi. Sama triknya dengan versi web. */}
            <Thread key={active ? "playing" : "idle"} playing={active} />
        </View>
    );
}

function Thread({ playing }: { playing: boolean }) {
    const [shown, setShown] = useState<string[]>([]);
    const [typing, setTyping] = useState(false);

    useEffect(() => {
        if (!playing) return;
        const timers: ReturnType<typeof setTimeout>[] = [];
        for (const line of SCRIPT) {
            if (line.typingFrom !== undefined) {
                timers.push(setTimeout(() => setTyping(true), line.typingFrom));
            }
            timers.push(
                setTimeout(() => {
                    setTyping(false);
                    setShown((ids) => [...ids, line.id]);
                }, line.at),
            );
        }
        return () => timers.forEach(clearTimeout);
    }, [playing]);

    return (
        <View className="flex-1 overflow-hidden rounded-2xl border border-zinc-200 bg-white">
            <View className="flex-row items-center gap-2.5 border-b border-zinc-200 px-3 py-2.5">
                <View className="size-8 items-center justify-center rounded-full bg-zinc-900">
                    <Text className="text-[11px] font-semibold text-white">CT</Text>
                </View>
                <View className="min-w-0">
                    <Text className="text-sm font-semibold text-zinc-900">cook-together</Text>
                    <Text className="text-xs text-zinc-500">3 members</Text>
                </View>
            </View>

            <View className="flex-1 justify-end gap-2.5 overflow-hidden p-3">
                {SCRIPT.filter((line) => shown.includes(line.id)).map((line) => (
                    <Bubble key={line.id} line={line} />
                ))}
                {typing ? <Typing /> : null}
            </View>

            <View className="flex-row items-center gap-2 border-t border-zinc-200 p-2.5">
                <View className="flex-1 rounded-full bg-zinc-100 px-3 py-2">
                    <Text className="text-xs text-zinc-400">Write a message…</Text>
                </View>
                <View className="size-8 items-center justify-center rounded-full bg-amber-500">
                    <Send size={16} color="white" />
                </View>
            </View>
        </View>
    );
}

function Avatar({ from }: { from: Speaker }) {
    const person = PEOPLE[from];
    return (
        <View className={cn("size-7 items-center justify-center rounded-full", person.className)}>
            {from === "mas" ? (
                <ChefHat size={14} color="white" />
            ) : (
                <Text className="text-[11px] font-semibold text-zinc-700">{person.initials}</Text>
            )}
        </View>
    );
}

function Bubble({ line }: { line: Line }) {
    const mine = line.from === "you";
    const person = PEOPLE[line.from];

    return (
        <Animated.View
            entering={FadeInUp.duration(300)}
            className={cn("flex-row items-end gap-2", mine && "flex-row-reverse")}
        >
            {mine ? null : <Avatar from={line.from} />}
            <View className="min-w-0 max-w-[80%] gap-1">
                {mine ? null : (
                    <Text className="px-1 text-[11px] font-medium text-zinc-500">{person.name}</Text>
                )}
                <View
                    className={cn(
                        "rounded-2xl px-3 py-2",
                        mine
                            ? "rounded-br-sm bg-zinc-900"
                            : line.from === "mas"
                                ? "rounded-bl-sm border border-amber-200 bg-amber-50"
                                : "rounded-bl-sm border border-zinc-200 bg-white",
                    )}
                >
                    <Text className={cn("text-[13px] leading-snug", mine ? "text-white" : "text-zinc-800")}>
                        {line.text}
                    </Text>
                    {line.recipe ? (
                        <View className="mt-2 flex-row items-center gap-2.5 rounded-xl border border-amber-200/70 bg-white p-2">
                            <View className="size-9 items-center justify-center rounded-lg bg-amber-100">
                                <Soup size={16} color="#B45309" />
                            </View>
                            <View className="min-w-0">
                                <Text className="text-[12px] font-semibold text-zinc-900">{line.recipe.title}</Text>
                                <Text className="text-[11px] text-zinc-500">{line.recipe.meta}</Text>
                            </View>
                        </View>
                    ) : null}
                </View>
            </View>
        </Animated.View>
    );
}

function Typing() {
    return (
        <Animated.View entering={FadeIn.duration(200)} className="flex-row items-end gap-2">
            <Avatar from="mas" />
            <View className="flex-row items-center gap-1 rounded-2xl rounded-bl-sm border border-amber-200 bg-amber-50 px-3 py-3">
                <Dot delay={0} />
                <Dot delay={150} />
                <Dot delay={300} />
            </View>
        </Animated.View>
    );
}

function Dot({ delay }: { delay: number }) {
    const translateY = useSharedValue(0);

    useEffect(() => {
        translateY.value = withDelay(
            delay,
            withRepeat(
                withTiming(-4, { duration: 450, easing: Easing.inOut(Easing.quad) }),
                -1,
                true,
            ),
        );
    }, [delay, translateY]);

    const style = useAnimatedStyle(() => ({
        transform: [{ translateY: translateY.value }],
    }));

    return (
        <Animated.View
            style={style}
            className="size-1.5 rounded-full bg-amber-600/70"
        />
    );
}