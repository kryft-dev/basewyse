import { openDocumentLink } from "@basewyse/api";
import { createFileRoute } from "@tanstack/react-router";

import { callerAddress } from "#/server/address.ts";
import { getAuth } from "#/server/auth.ts";
import { apiContext } from "#/server/core.ts";

// A document link (docs/api.md, Document links): one document's PDF, for a few minutes, as the
// member who asked would see it. It is never cached or sent on as a referrer.
async function open({ request, params }: { request: Request; params: { token: string } }) {
  const found = await openDocumentLink(
    { ...apiContext(request.headers, getAuth()), clientAddress: callerAddress(request) },
    params.token,
  );
  if (!found) {
    return new Response("This link has expired. Open the document in Basewyse again.", {
      status: 404,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
      },
    });
  }
  return new Response(Buffer.from(found.pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${found.fileName.replaceAll('"', "")}"`,
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

export const Route = createFileRoute("/api/documents/file/$token")({
  server: { handlers: { GET: open } },
});
