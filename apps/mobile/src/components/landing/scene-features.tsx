import { ScrollView, Text, View } from "react-native";
import Animated, { FadeInUp } from "react-native-reanimated";
import { ChefHat, Users, Refrigerator, Soup } from "@/lib/icons";
const FEATURES = [
  {
    icon: Users,
    title: "Cook groups",
    body: "Invite by username, link, or QR. Three groups at most, so it stays somewhere you go.",
  },
  {
    icon: Refrigerator,
    title: "What's left over",
    body: "Note what's still in the fridge. We'll be the ones remembering your carrots need cooking.",
  },
  {
    icon: Soup,
    title: "Recipes that fit",
    body: 'Ranked by how much of your fridge they already use — "5 of 8 ingredients".',
  },
  {
    icon: ChefHat,
    title: "Si Mas",
    body: "A cooking companion who chimes in when nobody can decide what to make.",
  },
];

export function FeaturesScene({ active }: { active: boolean }) {
  return (
    <ScrollView className="flex-1 px-5 pt-1 pb-2" showsVerticalScrollIndicator={false}>
      <View className="gap-2">
        <Text className="text-2xl font-semibold tracking-tight text-zinc-900">
          Cook together, waste nothing.
        </Text>
        <Text className="text-sm leading-relaxed text-zinc-500">
          Four things MasAsk handles for you.
        </Text>
      </View>

      <View className="mt-5 gap-2.5">
        {FEATURES.map(({ icon: Icon, title, body }, i) => {
          const card = (
            <View className="flex-row gap-3 rounded-2xl border border-zinc-200 bg-white p-3.5">
              <View className="size-9 items-center justify-center rounded-lg bg-amber-100">
                <Icon size={16} color="#B45309" />
              </View>
              <View className="min-w-0 flex-1 gap-1">
                <Text className="text-sm font-semibold text-zinc-900">{title}</Text>
                <Text className="text-xs leading-relaxed text-zinc-500">{body}</Text>
              </View>
            </View>
          );

          return active ? (
            <Animated.View key={title} entering={FadeInUp.duration(500).delay(i * 80)}>
              {card}
            </Animated.View>
          ) : (
            <View key={title}>{card}</View>
          );
        })}
      </View>
    </ScrollView>
  );
}