import { View } from "react-native";
import { useTheme } from "./theme";

/**
 * Кольцо цели дня (макет «1 · Путь»): золотая дуга по часовой стрелке от верха. Без библиотек рисования:
 * две половины кольца, каждая видна через свою половину-окно и поворачивается на свою долю.
 */
export function GoalRing({ value, size = 26, width = 4 }: { value: number; size?: number; width?: number }) {
  const t = useTheme();
  const deg = Math.max(0, Math.min(1, value)) * 360;
  const ring = { position: "absolute" as const, width: size, height: size, borderRadius: size / 2, borderWidth: width };
  const half = (side: "right" | "left", turn: number) => (
    <View style={{ position: "absolute", top: 0, left: side === "right" ? size / 2 : 0, width: size / 2, height: size, overflow: "hidden" }}>
      <View style={{ position: "absolute", top: 0, left: side === "right" ? -size / 2 : 0, width: size, height: size, transform: [{ rotate: `${turn}deg` }] }}>
        <View style={{ position: "absolute", top: 0, left: side === "right" ? 0 : size / 2, width: size / 2, height: size, overflow: "hidden" }}>
          <View style={[ring, { left: side === "right" ? 0 : -size / 2, borderColor: t.accent }]} />
        </View>
      </View>
    </View>
  );
  return (
    <View style={{ width: size, height: size }}>
      <View style={[ring, { borderColor: t.border }]} />
      {deg > 0 && half("right", Math.min(deg, 180))}
      {deg > 180 && half("left", deg - 180)}
    </View>
  );
}
