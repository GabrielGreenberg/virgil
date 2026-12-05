"use client";

import { CommentCard, type CommentCardProps } from "@/panels/_shared/CommentCard";

/**
 * The Cutter panel's comment card — the `cutter-comment` binding of the ONE
 * shared `CommentCard` (task 1687). Its twin in Revisions is the same
 * component under a different family token; see `CommentCard` for why the two
 * stopped being separate transcriptions.
 */
export function CutterCommentCard(props: CommentCardProps) {
  return <CommentCard {...props} family="cutter-comment" />;
}
