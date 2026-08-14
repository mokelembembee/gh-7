import { useRef, useState, type ComponentType } from "react";
import {
    Dimensions,
    Pressable,
    ScrollView,
    Text,
    View,
    type NativeScrollEvent,
    type NativeSyntheticEvent,
} from "react-native";
import { ArrowLeft, ArrowRight } from "@/lib/icons";
import { useReducedMotion } from "@/lib/reduced-motion";
import { cn } from "@/lib/utils";
import { ChatScene } from "./scene-chat";
import { FeaturesScene } from "./scene-features";
import { StartScene } from "./scene-start";

const SCENES: { id: string; label: string; Scene: ComponentType<{ active: boolean }> }[] = [
    { id: "chat", label: "Group chat", Scene: ChatScene },
    { id: "features", label: "Features", Scene: FeaturesScene },
    { id: "start", label: "Start", Scene: StartScene },
];

const { width: SCREEN_WIDTH } = Dimensions.get("window");

export function Landing() {
    const scrollRef = useRef<ScrollView>(null);
    const [index, setIndex] = useState(0);
    const last = SCENES.length - 1;
    const reducedMotion = useReducedMotion();

    const goTo = (to: number) => {
        const target = Math.min(Math.max(to, 0), last);
        scrollRef.current?.scrollTo({ x: target * SCREEN_WIDTH, animated: !reducedMotion });
        setIndex(target);
    };

    // Sumber kebenaran posisi tetap dari hasil scroll settle, bukan dari state
    // terpisah — jadi swipe dan tap dot nggak bisa saling beda pendapat.
    const onMomentumScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const settled = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
        setIndex((current) => (current === settled ? current : settled));
    };

    return (
        <View className="flex-1 bg-amber-50">
            <View className="flex-row items-center justify-between px-5 py-3">
                <Text className="text-sm font-semibold tracking-tight text-zinc-900">
                    Mas<Text className="text-amber-600">Ask</Text>
                </Text>
                <Pressable onPress={() => goTo(last)} hitSlop={8}>
                    <Text
                        className={cn(
                            "rounded-lg px-2 py-1 text-xs font-medium text-zinc-500",
                            index === last && "opacity-0",
                        )}
                    >
                        Skip
                    </Text>
                </Pressable>
            </View>

            <ScrollView
                ref={scrollRef}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={onMomentumScrollEnd}
                scrollEventThrottle={16}
                className="flex-1"
            >
                {SCENES.map(({ id, Scene }, i) => (
                    <View key={id} style={{ width: SCREEN_WIDTH }}>
                        <Scene active={i === index} />
                    </View>
                ))}
            </ScrollView>

            <View className="flex-row items-center justify-between px-5 py-4">
                <Pressable
                    onPress={() => goTo(index - 1)}
                    disabled={index === 0}
                    hitSlop={8}
                    className={cn(
                        "size-9 items-center justify-center rounded-full border border-zinc-300 bg-white",
                        index === 0 && "opacity-30",
                    )}
                >
                    <ArrowLeft size={16} color="#3f3f46" />
                </Pressable>

                <View className="flex-row items-center gap-1.5">
                    {SCENES.map((scene, i) => (
                        <Pressable key={scene.id} onPress={() => goTo(i)} hitSlop={6}>
                            <View
                                className={cn(
                                    "h-1.5 rounded-full",
                                    i === index ? "w-5 bg-amber-500" : "w-1.5 bg-zinc-300",
                                )}
                            />
                        </Pressable>
                    ))}
                </View>

                <Pressable
                    onPress={() => goTo(index + 1)}
                    disabled={index === last}
                    hitSlop={8}
                    className={cn(
                        "size-9 items-center justify-center rounded-full bg-zinc-900",
                        index === last && "opacity-30",
                    )}
                >
                    <ArrowRight size={16} color="white" />
                </Pressable>
            </View>
        </View>
    );
}