import { createFileRoute, redirect } from "@tanstack/react-router";

import {
  PortalHeading,
  PortalNote,
  PortalReviewRow,
  portalRows,
  usePortalReviews,
} from "#/components/portal-overview.tsx";
import { can } from "#/lib/session.ts";

export const Route = createFileRoute("/portal/reviews")({
  beforeLoad: ({ context }) => {
    if (!can(context.me, "portal.approvals")) {
      throw redirect({ to: "/portal" });
    }
  },
  head: () => ({ meta: [{ title: "Reviews" }] }),
  component: Reviews,
});

function Reviews() {
  const reviews = usePortalReviews(true);
  return (
    <>
      <PortalHeading>Reviews</PortalHeading>
      {reviews.isError && <PortalNote alert>Couldn’t load your reviews.</PortalNote>}
      {reviews.data &&
        (reviews.data.length > 0 ? (
          <ul className={portalRows}>
            {reviews.data.map((review) => (
              <PortalReviewRow key={review.id} review={review} />
            ))}
          </ul>
        ) : (
          <PortalNote>Reviews assigned to you will appear here.</PortalNote>
        ))}
    </>
  );
}
