// Keep the split threshold in sync with the conversation-layout container query.
export const SPLIT_MIN_WIDTH = 900;
export const MIN_CONVERSATION_WIDTH = 400;
export const MIN_SIDE_WIDTH = 360;

export const conversationSplitKey = (workspaceId: string, identityId: string) => `minu.conversation-split.v1.${workspaceId}.${identityId}`;

export function decodeSplitRatio(raw: string | null): number | undefined {
  if (!raw?.trim()) return;
  const ratio = Number(raw);
  return Number.isFinite(ratio) && ratio > 0 && ratio < 1 ? ratio : undefined;
}

export function clampSideWidth(total: number, side: number): number {
  return Math.max(MIN_SIDE_WIDTH, Math.min(total - MIN_CONVERSATION_WIDTH, side));
}

export function sidePaneWidth(total: number, ratio?: number): number | undefined {
  if (!Number.isFinite(total) || total < SPLIT_MIN_WIDTH) return;
  const preferred = ratio === undefined ? Math.min(768, total * 0.6) : total * ratio;
  return clampSideWidth(total, preferred);
}
