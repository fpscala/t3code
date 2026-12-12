import type { ReactNode } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import { FLOATING_TABS } from "./floating-workspace-tabs";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";

export function useSidebarListInsets(noticeClearance: number) {
  const insets = useSafeAreaInsets();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { fabSize } = useAndroidControlSizing();
  const workspace = useWorkspaceTabControls();
  return {
    nativeTopInset: 0,
    paddingHorizontal: 0,
    paddingBottom: Math.max(
      // The list ends this inset above the bottom the notice measures from.
      noticeClearance - insets.bottom,
      floatingTabsEnabled
        ? (workspace?.bottomClearance ??
            insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize) - insets.bottom
        : 16,
    ),
  };
}

/** Android draws the sidebar's bar in-tree, so the column needs no stack of its own. */
export function WorkspaceSidebarColumn(props: {
  readonly width: number;
  readonly children: ReactNode;
}) {
  return <>{props.children}</>;
}
