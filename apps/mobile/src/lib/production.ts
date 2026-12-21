import type { ApiClient } from "./api";

export type PortalApproval = Awaited<ReturnType<ApiClient["portal"]["approvals"]["list"]>>[number];

/** The words for an approval's status, as the web shows them. */
export const approvalWords = {
  pending: "Waiting on you",
  approved: "Approved",
  rejected: "Changes asked",
  withdrawn: "Withdrawn",
} as const;

/** The words for a production's stage. */
export const stageWords = {
  brief: "Brief",
  script: "Script",
  storyboard: "Storyboard",
  assets: "Assets",
  preview: "Preview",
  approval: "Approval",
  ready_for_delivery: "Ready for delivery",
  delivered: "Delivered",
} as const;

/** The stages in order, to show how far along a production is. */
export const STAGES = [
  "brief",
  "script",
  "storyboard",
  "assets",
  "preview",
  "approval",
  "ready_for_delivery",
  "delivered",
] as const satisfies ReadonlyArray<keyof typeof stageWords>;
