import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon, LightbulbIcon, XIcon } from "lucide-react";
import { memo, useState, useSyncExternalStore } from "react";
import { t3MemoryBridge } from "~/memory/t3MemoryBridge";
import { Button } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";

/** Displays Self-improvement review notices and pending memory deletion approvals. */
export const T3MemoryBanner = memo(function T3MemoryBanner(props: {
  readonly enabled: boolean;
  readonly activeThreadId: string | null;
}) {
  const mem = useSyncExternalStore(t3MemoryBridge.subscribe, t3MemoryBridge.getSnapshot);
  const [expanded, setExpanded] = useState(false);
  const gt = useGT();

  if (!props.enabled || !mem.connected) return null;

  const threadReviews = mem.reviews.filter(
    (r) => r.threadId === null || r.threadId === props.activeThreadId,
  );
  const latestReview = threadReviews[threadReviews.length - 1] ?? null;
  const pending = mem.pending;

  if (!latestReview && pending.length === 0) return null;

  const hasDetails =
    pending.length > 0 ||
    Boolean(
      latestReview &&
      (latestReview.addedUser.length > 0 ||
        latestReview.addedMemory.length > 0 ||
        latestReview.patchedSkill),
    );

  return (
    <ComposerBanner.Attachment className="transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none">
      <ComposerBanner.Root role="status" aria-label={gt`Self-improvement review`} variant="default">
        <ComposerBanner.Row>
          <ComposerBanner.Content className="min-w-0 gap-2">
            <LightbulbIcon className="size-3.5 shrink-0 text-warning-foreground" />
            <span className="shrink-0 font-medium text-warning-foreground">
              <T>Self-improvement review</T>
            </span>
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {latestReview ? latestReview.summary : null}
              {latestReview && pending.length > 0 ? " · " : null}
              {pending.length > 0 ? (
                <T>Background review staged memory cleanup for approval</T>
              ) : null}
            </span>
          </ComposerBanner.Content>

          <ComposerBanner.Actions className="flex-nowrap gap-1">
            {hasDetails ? (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={expanded ? gt`Yashirish` : gt`Tafsilotlarni ko‘rish`}
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? (
                  <ChevronUpIcon className="size-3.5" />
                ) : (
                  <ChevronDownIcon className="size-3.5" />
                )}
              </Button>
            ) : null}

            {pending.length > 0 ? (
              <>
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => t3MemoryBridge.approveAll()}
                >
                  <CheckIcon className="size-3" />
                  <T>Tasdiqlash</T>
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => t3MemoryBridge.discardAll()}
                >
                  <T>Bekor qilish</T>
                </Button>
              </>
            ) : null}

            {latestReview && pending.length === 0 ? (
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Yopish`}
                onClick={() => t3MemoryBridge.dismiss(latestReview.id)}
              >
                <XIcon className="size-3.5" />
              </Button>
            ) : null}
          </ComposerBanner.Actions>
        </ComposerBanner.Row>

        {expanded && hasDetails ? (
          <div className="flex flex-col gap-2 border-t border-border/50 px-3 py-2 text-xs">
            {latestReview?.addedUser.map((item) => (
              <div key={item} className="text-foreground">
                <span className="font-medium text-muted-foreground">
                  <T>User:</T>{" "}
                </span>
                {item}
              </div>
            ))}
            {latestReview?.addedMemory.map((item) => (
              <div key={item} className="text-foreground">
                <span className="font-medium text-muted-foreground">
                  <T>Memory:</T>{" "}
                </span>
                {item}
              </div>
            ))}
            {pending.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-2 rounded-md bg-muted/40 p-2"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-muted-foreground">
                    <T>O‘chirish taklifi</T> ({item.target}): {item.reason}
                  </div>
                  <div className="line-through opacity-75">{item.existing}</div>
                  {item.replacement ? <div>→ {item.replacement}</div> : null}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="secondary"
                    aria-label={gt`Tasdiqlash`}
                    onClick={() => t3MemoryBridge.approve(item.id)}
                  >
                    <CheckIcon className="size-3" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Bekor qilish`}
                    onClick={() => t3MemoryBridge.discard(item.id)}
                  >
                    <XIcon className="size-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
});
