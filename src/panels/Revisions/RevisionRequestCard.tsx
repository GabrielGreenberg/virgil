"use client";

import { CommentCard, type CommentCardProps } from "@/panels/_shared/CommentCard";

/**
 * The Revisions panel's comment card — the `revision-comment` binding of the
 * ONE shared `CommentCard` (task 1687). Its twin in Cutter is the same
 * component under a different family token; see `CommentCard` for why the two
 * stopped being separate transcriptions.
 */
export function RevisionRequestCard(props: CommentCardProps) {
  return <CommentCard {...props} family="revision-comment" />;
}
