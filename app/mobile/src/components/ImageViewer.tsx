import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { apiErrorMessage, type Mark } from "../api/client";
import { pointToRatio } from "../pageImage";
import { colors, radius } from "../theme";

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const DOUBLE_TAP_SCALE = 2.5;
const SPRING = { damping: 20, stiffness: 220 };

const PIN = 30;
const LABELS = ["欲しい", "行きたい", "これ見て"];

interface Point {
  x: number;
  y: number;
}

// 画像の上の印。画像と一緒に動くが、拡大しても同じ大きさで見せる
function Pin({
  point,
  fit,
  scale,
  text,
  active,
  onPress,
}: {
  point: Point;
  fit: { w: number; h: number };
  scale: SharedValue<number>;
  text: string;
  active: boolean;
  onPress?: () => void;
}) {
  const keepSize = useAnimatedStyle(() => ({ transform: [{ scale: 1 / scale.value }] }));
  return (
    <Animated.View
      style={[styles.pinBox, { left: point.x * fit.w - PIN / 2, top: point.y * fit.h - PIN / 2 }, keepSize]}
      pointerEvents={onPress ? "auto" : "none"}
    >
      <Pressable
        style={[styles.pin, active && styles.pinActive]}
        onPress={onPress}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`印 ${text}`}
      >
        <Text style={styles.pinText}>{text}</Text>
      </Pressable>
    </Animated.View>
  );
}

// ピンチで拡大・縮小、拡大中は1本指で移動、ダブルタップで 1倍 ↔ 2.5倍。
// 拡大は指の中心（ダブルタップは押した位置）を基準にする。
// marking の間は、1回のタップを「印を付ける場所」として onPick に渡す（ダブルタップの拡大は止める）
function ZoomableImage({
  uri,
  pins,
  selected,
  draft,
  marking,
  onPick,
  onSelect,
}: {
  uri: string;
  pins: { mark: Mark; no: number }[];
  selected: string | null;
  draft: Point | null;
  marking: boolean;
  onPick: (x: number, y: number) => void;
  onSelect: (id: string) => void;
}) {
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);

  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const startScale = useSharedValue(1);
  const startTx = useSharedValue(0);
  const startTy = useSharedValue(0);
  const startFx = useSharedValue(0);
  const startFy = useSharedValue(0);
  // 枠と、枠に収めた画像の大きさ（ワークレットから読む）
  const boxW = useSharedValue(0);
  const boxH = useSharedValue(0);
  const fitW = useSharedValue(0);
  const fitH = useSharedValue(0);

  // ページが変わったら等倍に戻し、画像の大きさを取り直す
  useEffect(() => {
    scale.value = 1;
    tx.value = 0;
    ty.value = 0;
    setNatural(null);
    let alive = true;
    Image.getSize(
      uri,
      (w, h) => alive && setNatural({ w, h }),
      () => alive && setNatural({ w: 1, h: Math.SQRT2 })
    );
    return () => {
      alive = false;
    };
  }, [uri]); // eslint-disable-line react-hooks/exhaustive-deps

  let fit: { w: number; h: number } | null = null;
  if (box && natural) {
    const k = Math.min(box.w / natural.w, box.h / natural.h);
    fit = { w: natural.w * k, h: natural.h * k };
  }
  useEffect(() => {
    if (!box || !fit) return;
    boxW.value = box.w;
    boxH.value = box.h;
    fitW.value = fit.w;
    fitH.value = fit.h;
  }, [box?.w, box?.h, fit?.w, fit?.h]); // eslint-disable-line react-hooks/exhaustive-deps

  // 拡大した画像の端が枠の内側に入り込まないように移動量を制限する
  const clampX = (x: number, s: number) => {
    "worklet";
    const max = Math.max(0, (fitW.value * s - boxW.value) / 2);
    return Math.min(max, Math.max(-max, x));
  };
  const clampY = (y: number, s: number) => {
    "worklet";
    const max = Math.max(0, (fitH.value * s - boxH.value) / 2);
    return Math.min(max, Math.max(-max, y));
  };
  const settle = () => {
    "worklet";
    const s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale.value));
    if (s <= 1.01) {
      scale.value = withSpring(1, SPRING);
      tx.value = withSpring(0, SPRING);
      ty.value = withSpring(0, SPRING);
      return;
    }
    scale.value = withSpring(s, SPRING);
    tx.value = withSpring(clampX(tx.value, s), SPRING);
    ty.value = withSpring(clampY(ty.value, s), SPRING);
  };

  const pinch = usePinchGesture({
    onActivate: (e) => {
      "worklet";
      startScale.value = scale.value;
      startTx.value = tx.value;
      startTy.value = ty.value;
      startFx.value = e.focalX - boxW.value / 2;
      startFy.value = e.focalY - boxH.value / 2;
    },
    onUpdate: (e) => {
      "worklet";
      // 少しだけ範囲外まで動かせる（離すと戻る）
      const s = Math.min(MAX_SCALE * 1.3, Math.max(MIN_SCALE * 0.6, startScale.value * e.scale));
      const ratio = s / startScale.value;
      const fx = e.focalX - boxW.value / 2;
      const fy = e.focalY - boxH.value / 2;
      // 拡大を始めたときに指の下にあった点が、今の指の下に来るように動かす
      tx.value = fx - ratio * (startFx.value - startTx.value);
      ty.value = fy - ratio * (startFy.value - startTy.value);
      scale.value = s;
    },
    onDeactivate: () => {
      "worklet";
      settle();
    },
  });

  const pan = usePanGesture({
    maxPointers: 1,
    onActivate: () => {
      "worklet";
      startTx.value = tx.value;
      startTy.value = ty.value;
    },
    onUpdate: (e) => {
      "worklet";
      if (scale.value <= 1.01) return;
      tx.value = clampX(startTx.value + e.translationX, scale.value);
      ty.value = clampY(startTy.value + e.translationY, scale.value);
    },
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    enabled: !marking,
    onActivate: (e) => {
      "worklet";
      if (scale.value > 1.01) {
        scale.value = withTiming(1);
        tx.value = withTiming(0);
        ty.value = withTiming(0);
        return;
      }
      const s = DOUBLE_TAP_SCALE;
      const fx = e.x - boxW.value / 2;
      const fy = e.y - boxH.value / 2;
      scale.value = withTiming(s);
      tx.value = withTiming(clampX((1 - s) * fx, s));
      ty.value = withTiming(clampY((1 - s) * fy, s));
    },
  });

  const markTap = useTapGesture({
    enabled: marking,
    maxDistance: 12, // 拡大中に指で動かしたのを、印と間違えない
    onActivate: (e) => {
      "worklet";
      const at = pointToRatio(e.x, e.y, {
        boxW: boxW.value,
        boxH: boxH.value,
        fitW: fitW.value,
        fitH: fitH.value,
        scale: scale.value,
        tx: tx.value,
        ty: ty.value,
      });
      if (at) scheduleOnRN(onPick, at.x, at.y);
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap, markTap);

  const animated = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox({ w: width, h: height });
  };

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={styles.stage} onLayout={onLayout} collapsable={false}>
        {fit ? (
          <Animated.View style={[{ width: fit.w, height: fit.h }, animated]}>
            <Image source={{ uri }} style={styles.fill} resizeMode="contain" />
            {pins.map(({ mark, no }) => (
              <Pin
                key={mark.id}
                point={mark}
                fit={fit}
                scale={scale}
                text={String(no)}
                active={selected === mark.id}
                onPress={marking ? undefined : () => onSelect(mark.id)}
              />
            ))}
            {draft && <Pin point={draft} fit={fit} scale={scale} text="＋" active />}
          </Animated.View>
        ) : (
          <ActivityIndicator color="#fff" />
        )}
      </Animated.View>
    </GestureDetector>
  );
}

// 書類画像の全画面表示（黒背景）。複数ページは下のページ送りで切り替える。
// 「印を付ける」を押してから画像をタップすると、その場所にメモ付きの印を付けられる（家族に知らせる）。
export function ImageViewer({
  visible,
  uri,
  loading,
  page,
  pageCount,
  marks,
  canMark,
  startMarking,
  focusMark,
  onAddMark,
  onDeleteMark,
  onPage,
  onClose,
}: {
  visible: boolean;
  uri: string | null;
  loading: boolean;
  page: number;
  pageCount: number;
  marks: Mark[]; // 書類の全ページの印（この並びで番号を付ける）
  canMark: boolean;
  startMarking: boolean; // 開いたらすぐ印を付けられるようにする
  focusMark: string | null; // 開いたときに中身を出す印
  onAddMark: (mark: Pick<Mark, "page" | "x" | "y" | "label">) => Promise<void>;
  onDeleteMark: (mark: Mark) => void;
  onPage: (p: number) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [marking, setMarking] = useState(false);
  const [draft, setDraft] = useState<Point | null>(null);
  const [label, setLabel] = useState(LABELS[0]);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setMarking(startMarking && canMark);
    setDraft(null);
    setSelected(focusMark);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const pins = marks.map((mark, i) => ({ mark, no: i + 1 })).filter((p) => p.mark.page === page);
  const opened = pins.find((p) => p.mark.id === selected) ?? null;

  function pick(x: number, y: number) {
    if (saving) return;
    setDraft({ x, y });
  }

  function toggleMarking() {
    setMarking((m) => !m);
    setDraft(null);
    setSelected(null);
  }

  function changePage(p: number) {
    setDraft(null);
    setSelected(null);
    onPage(p);
  }

  async function save() {
    if (!draft || !label.trim()) return;
    setSaving(true);
    try {
      await onAddMark({ page, ...draft, label: label.trim() });
      setDraft(null); // 続けて別の場所にも付けられるよう、印を付ける状態は続ける
      setLabel(LABELS[0]);
    } catch (e) {
      Alert.alert("エラー", apiErrorMessage(e, "印を付けられませんでした。"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      visible={visible}
      animationType="fade"
      onRequestClose={() => (draft ? setDraft(null) : onClose())}
      statusBarTranslucent
    >
      {/* Android の Modal は別ウィンドウなので、ジェスチャーのルートを置き直す */}
      <GestureHandlerRootView style={styles.root}>
        {uri && !loading ? (
          <ZoomableImage
            uri={uri}
            pins={pins}
            selected={selected}
            draft={draft}
            marking={marking}
            onPick={pick}
            onSelect={(id) => setSelected((s) => (s === id ? null : id))}
          />
        ) : (
          <ActivityIndicator style={styles.fill} color="#fff" />
        )}

        <TouchableOpacity
          style={[styles.close, { top: insets.top + 8 }]}
          onPress={onClose}
          hitSlop={10}
          accessibilityLabel="閉じる"
        >
          <Ionicons name="close" size={24} color="#fff" />
        </TouchableOpacity>

        {/* 印のメモ。キーボードに隠れないよう、画面の上に出す */}
        {draft && (
          <View style={[styles.form, { top: insets.top + 56 }]}>
            <View style={styles.presets}>
              {LABELS.map((l) => (
                <TouchableOpacity
                  key={l}
                  style={[styles.preset, label === l && styles.presetActive]}
                  onPress={() => setLabel(l)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: label === l }}
                >
                  <Text style={[styles.presetText, label === l && styles.presetTextActive]}>{l}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={styles.input}
              value={label}
              onChangeText={setLabel}
              placeholder="家族へのメモ（例: 2つ欲しい）"
              placeholderTextColor={colors.textSubtle}
              maxLength={100}
              returnKeyType="done"
              selectTextOnFocus
            />
            <View style={styles.formActions}>
              <TouchableOpacity style={styles.formBtn} onPress={() => setDraft(null)} disabled={saving}>
                <Text style={styles.formBtnText}>キャンセル</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.formBtn, styles.formBtnMain, (saving || !label.trim()) && { opacity: 0.5 }]}
                onPress={save}
                disabled={saving || !label.trim()}
              >
                {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.formBtnMainText}>印を付ける</Text>}
              </TouchableOpacity>
            </View>
          </View>
        )}

        <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
          {opened && (
            <View style={styles.opened}>
              <View style={[styles.pin, styles.pinActive]}>
                <Text style={styles.pinText}>{opened.no}</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.openedLabel}>{opened.mark.label}</Text>
                <Text style={styles.openedName}>{opened.mark.user_name}</Text>
              </View>
              {opened.mark.can_delete && (
                <TouchableOpacity onPress={() => onDeleteMark(opened.mark)} hitSlop={10} accessibilityLabel="印を消す">
                  <Ionicons name="trash-outline" size={20} color="#fff" />
                </TouchableOpacity>
              )}
            </View>
          )}
          {canMark && (
            <TouchableOpacity
              style={[styles.markBtn, marking && styles.markBtnActive]}
              onPress={toggleMarking}
              disabled={saving}
              accessibilityRole="button"
              accessibilityState={{ selected: marking }}
            >
              <Ionicons name={marking ? "checkmark" : "location-outline"} size={17} color="#fff" />
              <Text style={styles.markBtnText}>{marking ? "印を付け終わる" : "印を付ける"}</Text>
            </TouchableOpacity>
          )}
          {pageCount > 1 && (
            <View style={styles.pager}>
              <TouchableOpacity
                style={styles.pagerBtn}
                disabled={page <= 0}
                onPress={() => changePage(page - 1)}
                accessibilityLabel="前のページ"
              >
                <Ionicons name="chevron-back" size={20} color={page <= 0 ? "rgba(255,255,255,0.3)" : "#fff"} />
              </TouchableOpacity>
              <Text style={styles.pagerLabel}>{page + 1} / {pageCount}</Text>
              <TouchableOpacity
                style={styles.pagerBtn}
                disabled={page >= pageCount - 1}
                onPress={() => changePage(page + 1)}
                accessibilityLabel="次のページ"
              >
                <Ionicons
                  name="chevron-forward"
                  size={20}
                  color={page >= pageCount - 1 ? "rgba(255,255,255,0.3)" : "#fff"}
                />
              </TouchableOpacity>
            </View>
          )}
          <Text style={styles.hint}>
            {marking ? "印を付けたい場所をタップ（ピンチで拡大できます）" : "ピンチで拡大・ダブルタップで切り替え"}
          </Text>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  stage: { flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  fill: { width: "100%", height: "100%" },
  close: {
    position: "absolute",
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center",
  },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", gap: 10 },
  pager: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.16)",
    borderRadius: 999,
    paddingHorizontal: 4,
  },
  pagerBtn: { paddingHorizontal: 14, paddingVertical: 9 },
  pagerLabel: { color: "#fff", fontWeight: "600", fontSize: 15, minWidth: 56, textAlign: "center" },
  hint: { color: "rgba(255,255,255,0.6)", fontSize: 12 },
  pinBox: { position: "absolute", width: PIN, height: PIN },
  pin: {
    width: PIN,
    height: PIN,
    borderRadius: PIN / 2,
    backgroundColor: colors.danger,
    borderWidth: 2,
    borderColor: "#fff",
    alignItems: "center",
    justifyContent: "center",
  },
  pinActive: { backgroundColor: colors.primary },
  pinText: { color: "#fff", fontWeight: "800", fontSize: 13 },
  markBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(255,255,255,0.18)",
    borderRadius: radius.pill,
    paddingHorizontal: 18,
    paddingVertical: 11,
  },
  markBtnActive: { backgroundColor: colors.primary },
  markBtnText: { color: "#fff", fontWeight: "700", fontSize: 14 },
  opened: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    alignSelf: "stretch",
    marginHorizontal: 16,
    backgroundColor: "rgba(15,23,42,0.85)",
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  openedLabel: { color: "#fff", fontWeight: "700", fontSize: 15 },
  openedName: { color: "rgba(255,255,255,0.7)", fontSize: 12, marginTop: 2 },
  form: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 14,
    gap: 12,
  },
  presets: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  preset: { borderRadius: radius.pill, backgroundColor: colors.surfaceMuted, paddingHorizontal: 14, paddingVertical: 8 },
  presetActive: { backgroundColor: colors.primarySoft },
  presetText: { color: colors.textMuted, fontWeight: "600", fontSize: 14 },
  presetTextActive: { color: colors.primary, fontWeight: "700" },
  input: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 16,
    color: colors.text,
  },
  formActions: { flexDirection: "row", gap: 10 },
  formBtn: { flex: 1, borderRadius: radius.md, paddingVertical: 12, alignItems: "center", backgroundColor: colors.surfaceMuted },
  formBtnText: { color: colors.textMuted, fontWeight: "700" },
  formBtnMain: { backgroundColor: colors.primary },
  formBtnMainText: { color: "#fff", fontWeight: "700" },
});
