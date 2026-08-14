
import type { ComponentType } from "react";
import * as Icons from "lucide-react-native";

type IconType = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

export const ChefHat = Icons.ChefHat as unknown as IconType;
export const Refrigerator = Icons.Refrigerator as unknown as IconType;
export const Soup = Icons.Soup as unknown as IconType;
export const Users = Icons.Users as unknown as IconType;
export const Send = Icons.Send as unknown as IconType;
export const ArrowLeft = Icons.ArrowLeft as unknown as IconType;
export const ArrowRight = Icons.ArrowRight as unknown as IconType;
export const Store = Icons.Store as unknown as IconType;