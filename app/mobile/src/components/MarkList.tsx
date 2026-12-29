import { View, Text, TouchableOpacity, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { Mark } from "../api/client";
import { colors, radius } from "../theme";

// 書類詳細の「画像の印」の一覧。番号は画像の上の印と同じ。押すと全画面でその印を開く
export function MarkList({
  marks,
  pageCount,
  onOpen,
  onDelete,
}: {
  marks: Mark[];
  pageCount: number;
  onOpen: (mark: Mark) => void;
  onDelete: (mark: Mark) => void;
}) {
  if (marks.length === 0) return null;
  return (
    <>
      <Text style={styles.section}>画像の印（{marks.length}）</Text>
      <View style={styles.card}>
        {marks.map((m, i) => (
          <TouchableOpacity
            key={m.id}
            style={[styles.row, i > 0 && styles.rowBorder]}
            onPress={() => onOpen(m)}
            accessibilityRole="button"
            accessibilityLabel={`印 ${i + 1} ${m.user_name} ${m.label}`}
          >
            <View style={styles.no}>
              <Text style={styles.noText}>{i + 1}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{m.label}</Text>
              <Text style={styles.name}>
                {m.user_name}
                {pageCount > 1 ? ` · ${m.page + 1}ページ目` : ""}
              </Text>
            </View>
            {m.can_delete && (
              <TouchableOpacity onPress={() => onDelete(m)} hitSlop={10} accessibilityLabel="印を消す">
                <Ionicons name="trash-outline" size={18} color={colors.textSubtle} />
              </TouchableOpacity>
            )}
          </TouchableOpacity>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 13, fontWeight: "700", color: colors.textMuted, marginBottom: 8 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, paddingHorizontal: 14, paddingVertical: 4, marginBottom: 20 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  no: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.danger, alignItems: "center", justifyContent: "center" },
  noText: { color: "#fff", fontWeight: "800", fontSize: 12 },
  label: { color: colors.text, fontSize: 15, fontWeight: "600" },
  name: { color: colors.textMuted, fontSize: 12, marginTop: 2 },
});
