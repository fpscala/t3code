import { T, useGT } from "gt-react-native";
import { memo } from "react";
import { Modal, Pressable, StatusBar, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ComposerSurface } from "../../components/ComposerSurface";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { UzbekAuroraWave } from "./UzbekAuroraWave";
import type { UzbekVoiceController } from "./useUzbekVoiceSession";

const STAGE_BG = "#050811";
const PILL_BG = "rgba(148, 178, 216, 0.14)";
const PILL_BORDER = "rgba(186, 214, 248, 0.18)";
const CONTROL_BG = "rgba(148, 178, 216, 0.16)";
const CONTROL_BORDER = "rgba(186, 214, 248, 0.20)";
const MUTED_BG = "rgba(226, 236, 248, 0.94)";
const MUTED_BORDER = "rgba(255, 255, 255, 0.96)";
const FG_PRIMARY = "#F1F5FC";
const FG_MUTED = "rgba(226, 236, 248, 0.72)";
const FG_DARK = "#090D18";
const BAR_SHAPE = { borderRadius: 22, borderCurve: "circular", overflow: "hidden" } as const;

const styles = StyleSheet.create({
  stage: {
    flex: 1,
    backgroundColor: STAGE_BG,
    justifyContent: "space-between",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    gap: 10,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
    borderWidth: 1,
    backgroundColor: PILL_BG,
    borderColor: PILL_BORDER,
  },
  titlePill: {
    flex: 1,
    maxWidth: 210,
    justifyContent: "center",
  },
  centerStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    gap: 14,
  },
  statusHeading: {
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.4,
    color: FG_PRIMARY,
    textAlign: "center",
  },
  hintText: {
    fontSize: 13,
    lineHeight: 18,
    color: FG_MUTED,
    textAlign: "center",
    maxWidth: 300,
  },
  bottomControls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 20,
    paddingHorizontal: 24,
  },
  circleButton: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
});

function CircleControl(props: {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
  readonly activeLight?: boolean;
  readonly large?: boolean;
}) {
  const size = props.large ? 66 : 56;
  const iconSize = props.large ? 25 : 21;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.circleButton,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: props.activeLight ? MUTED_BG : CONTROL_BG,
          borderColor: props.activeLight ? MUTED_BORDER : CONTROL_BORDER,
          opacity: pressed ? 0.78 : 1,
          transform: [{ scale: pressed ? 0.95 : 1 }],
        },
      ]}
    >
      <SymbolView
        name={props.icon}
        size={iconSize}
        tintColor={props.activeLight ? FG_DARK : FG_PRIMARY}
        type="monochrome"
      />
    </Pressable>
  );
}

/** Full-screen Uzbek Live Voice modal with Aurora Wave and minimize-to-chat. */
export const UzbekVoiceOverlay = memo(function UzbekVoiceOverlay(props: {
  readonly voice: UzbekVoiceController;
  readonly threadTitle: string | null;
  readonly hasPendingRequests: boolean;
}) {
  const gt = useGT();
  const { voice, threadTitle, hasPendingRequests } = props;
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();

  const visible = voice.active && !voice.minimized;
  const displayTitle = threadTitle?.trim() || gt`Ovozli suhbat`;
  const waveWidth = Math.min(screenWidth - 20, 440);
  const canTapWave = voice.phase === "hearing" || voice.phase === "speaking";

  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      onRequestClose={() => voice.setMinimized(true)}
    >
      <View
        style={[
          styles.stage,
          {
            paddingTop: Math.max(insets.top, 16) + 10,
            paddingBottom: Math.max(insets.bottom, 20) + 18,
          },
        ]}
      >
        <StatusBar barStyle="light-content" />

        {/* Top bar: speaker switch, thread title pill, minimize to chat */}
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Ovoz turini almashtirish`}
            onPress={voice.toggleSpeaker}
            style={({ pressed }) => [styles.pill, { opacity: pressed ? 0.72 : 1 }]}
          >
            <Text className="font-t3-medium text-xs" style={{ color: FG_PRIMARY }}>
              {voice.speaker === "f1" ? <T>Ayol</T> : <T>Erkak</T>}
            </Text>
          </Pressable>

          <View style={[styles.pill, styles.titlePill]}>
            <SymbolView name="waveform" size={14} tintColor={FG_PRIMARY} type="monochrome" />
            <Text
              numberOfLines={1}
              className="shrink font-t3-medium text-xs"
              style={{ color: FG_PRIMARY }}
            >
              {displayTitle}
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Chatga qaytish`}
            onPress={() => voice.setMinimized(true)}
            style={({ pressed }) => [styles.pill, { opacity: pressed ? 0.72 : 1 }]}
          >
            <SymbolView
              name="chevron.down"
              size={13}
              weight="semibold"
              tintColor={FG_PRIMARY}
              type="monochrome"
            />
            <Text className="font-t3-medium text-xs" style={{ color: FG_PRIMARY }}>
              <T>Chatga</T>
            </Text>
          </Pressable>
        </View>

        {/* Center stage: flowing Aurora Wave + live Uzbek status */}
        <View style={styles.centerStage}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              voice.phase === "speaking"
                ? gt`Javobni to‘xtatish`
                : voice.phase === "hearing"
                  ? gt`Gapni yuborish`
                  : gt`Ovoz to‘lqini`
            }
            disabled={!canTapWave}
            onPress={voice.finishListeningNow}
          >
            <UzbekAuroraWave
              phase={voice.phase}
              levelRef={voice.levelRef}
              micOff={voice.micOff}
              paused={voice.paused}
              width={waveWidth}
              height={220}
            />
          </Pressable>

          <Text className="font-t3-medium" style={styles.statusHeading}>
            {voice.statusText}
          </Text>

          {voice.phase === "hearing" ? (
            <Text style={styles.hintText}>
              <T>Tugatish uchun to‘lqinni bosing yoki to‘xtang</T>
            </Text>
          ) : voice.phase === "speaking" ? (
            <Text style={styles.hintText}>
              <T>To‘xtatish uchun to‘lqinni bosing</T>
            </Text>
          ) : null}

          {hasPendingRequests ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Agent sizdan javob kutyapti: chatni ochish`}
              onPress={() => voice.setMinimized(true)}
              style={({ pressed }) => [
                styles.pill,
                { marginTop: 6, height: 42, paddingHorizontal: 18, opacity: pressed ? 0.76 : 1 },
              ]}
            >
              <Text className="font-t3-medium text-xs" style={{ color: FG_PRIMARY }}>
                <T>Agent javob kutyapti: chatni ochish</T>
              </Text>
            </Pressable>
          ) : null}

          {voice.problem ? <Text style={styles.hintText}>{voice.problem}</Text> : null}
        </View>

        {/* Bottom controls: calm neutral circles, zero red */}
        <View style={styles.bottomControls}>
          <CircleControl
            label={voice.micOff ? gt`Mikrofonni yoqish` : gt`Mikrofonni o‘chirish`}
            icon={voice.micOff ? "mic.slash.fill" : "mic.fill"}
            activeLight={voice.micOff}
            large
            onPress={voice.toggleMic}
          />

          {voice.phase === "speaking" ? (
            <CircleControl
              label={gt`Javobni to‘xtatish`}
              icon="speaker.slash.fill"
              onPress={voice.interruptSpeaking}
            />
          ) : (
            <CircleControl
              label={voice.paused ? gt`Davom ettirish` : gt`To‘xtatib turish`}
              icon={voice.paused ? "play.fill" : "pause.fill"}
              onPress={voice.togglePause}
            />
          )}

          <CircleControl label={gt`Ovozli suhbatni yopish`} icon="xmark" onPress={voice.close} />
        </View>
      </View>
    </Modal>
  );
});

/** Compact bar above the composer when live voice chat is minimized to view the thread. */
export const UzbekVoiceMiniBar = memo(function UzbekVoiceMiniBar(props: {
  readonly voice: UzbekVoiceController;
}) {
  const gt = useGT();
  const { voice } = props;
  if (!voice.active || !voice.minimized) return null;

  return (
    <Animated.View
      className="shrink-0 px-3 pb-2"
      entering={FadeInDown.duration(180)}
      exiting={FadeOut.duration(120)}
    >
      <ComposerSurface animateLayout={false} style={BAR_SHAPE}>
        <View
          accessibilityRole="toolbar"
          accessibilityLabel={gt`Ovozli suhbat`}
          className="h-11 flex-row items-center px-1.5"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Ovozli suhbat oynasini ochish`}
            onPress={() => voice.setMinimized(false)}
            className="h-11 min-w-0 flex-1 flex-row items-center gap-2 px-2.5 active:opacity-70"
          >
            <SymbolView
              name="waveform"
              size={15}
              tintColor={voice.micOff || voice.paused ? "#94A3B8" : "#38BDF8"}
              type="monochrome"
            />
            <Text
              numberOfLines={1}
              className="min-w-0 shrink font-t3-medium text-sm text-foreground"
            >
              {voice.statusText}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={voice.micOff ? gt`Mikrofonni yoqish` : gt`Mikrofonni o‘chirish`}
            onPress={voice.toggleMic}
            className="h-10 w-10 items-center justify-center active:opacity-70"
          >
            <SymbolView
              name={voice.micOff ? "mic.slash.fill" : "mic.fill"}
              size={16}
              tintColorClassName={voice.micOff ? "accent-icon-muted" : "accent-icon"}
              type="monochrome"
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Ovozli suhbatni kengaytirish`}
            onPress={() => voice.setMinimized(false)}
            className="h-10 w-10 items-center justify-center active:opacity-70"
          >
            <SymbolView
              name="arrow.up.left.and.arrow.down.right"
              size={14}
              tintColorClassName="accent-icon"
              type="monochrome"
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Ovozli suhbatni tugatish`}
            onPress={voice.close}
            className="h-10 w-10 items-center justify-center active:opacity-70"
          >
            <SymbolView
              name="xmark"
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
        </View>
      </ComposerSurface>
    </Animated.View>
  );
});
