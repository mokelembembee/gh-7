import { Pressable, Text, type PressableProps } from "react-native";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
    "flex-row items-center justify-center rounded-xl",
    {
        variants: {
            variant: {
                default: "bg-zinc-900 active:bg-zinc-700",
                outline: "border border-zinc-300 bg-white active:bg-zinc-50",
            },
            size: {
                default: "h-10 px-4",
                lg: "h-12 px-6",
                sm: "h-8 px-3",
            },
        },
        defaultVariants: { variant: "default", size: "default" },
    },
);

// Warna teks ikut variant — teks putih di atas tombol gelap, teks gelap di
// atas tombol outline. Dipisah dari buttonVariants karena ini nempel di
// <Text>, bukan di container <Pressable>.
const textVariants = cva("text-sm font-medium", {
    variants: {
        variant: {
            default: "text-white",
            outline: "text-zinc-900",
        },
    },
    defaultVariants: { variant: "default" },
});

type ButtonProps = Omit<PressableProps, "children"> &
    VariantProps<typeof buttonVariants> & {
        children: React.ReactNode;
    };

export function Button({
    className,
    variant = "default",
    size = "default",
    disabled,
    children,
    ...props
}: ButtonProps) {
    return (
        <Pressable
            disabled={disabled}
            className={cn(buttonVariants({ variant, size }), disabled && "opacity-60", className)}
            {...props}
        >
            {typeof children === "string" ? (
                <Text className={textVariants({ variant })}>{children}</Text>
            ) : (
                children
            )}
        </Pressable>
    );
}

export type ButtonVariants = VariantProps<typeof buttonVariants>;