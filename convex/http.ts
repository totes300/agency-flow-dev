import { receive as receiveWorkflowRequest, REQUEST_PATH } from "./workflows/request";
import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { WebhookEvent } from "@clerk/backend";
import { Webhook } from "svix";
import type { Id } from "./_generated/dataModel";
import { upload as mcpUpload } from "./mcpFileUploads";
import { upload as appUpload, uploadPreflight as appUploadPreflight } from "./fileUploads";

const http = httpRouter();

// ─── Public image serving (permanent URLs for editor content) ────────────────
// NOTE: Intentionally unauthenticated — these URLs are embedded as `src` attributes
// in Tiptap JSON stored in task descriptions and comments. Adding auth would break
// all existing images. Storage IDs are UUIDs (unguessable), but consider adding
// a signed-URL or token-based scheme in a future iteration for defense-in-depth.
http.route({
  path: "/image",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const { searchParams } = new URL(request.url);
    const storageId = searchParams.get("id");
    if (!storageId) {
      return new Response("Missing id parameter", { status: 400 });
    }
    const blob = await ctx.storage.get(storageId as Id<"_storage">);
    if (!blob) {
      return new Response("Image not found", { status: 404 });
    }
    return new Response(blob, {
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
        "Content-Type": blob.type || "application/octet-stream",
      },
    });
  }),
});

// ─── MCP file uploads (docs/prd-mcp.md D18, §10) ─────────────────────────────
// The upload URL create_upload returns: stores exactly the announced bytes,
// once, within the hour. The single-use uploadId in the URL is the
// capability (convex/mcpFileUploads.ts).
http.route({
  path: "/mcp-upload",
  method: "POST",
  handler: mcpUpload,
});

// ─── App file uploads (task + comment attachments) ───────────────────────────
// The upload URL fileUploads:generateUploadUrl returns: stores the bytes once,
// within the hour, bound to the uploader (convex/fileUploads.ts). The browser
// posts cross-origin, hence the preflight route.
http.route({
  path: "/upload",
  method: "POST",
  handler: appUpload,
});

http.route({
  path: "/upload",
  method: "OPTIONS",
  handler: appUploadPreflight,
});

// ─── Workflows that start from an incoming request ───────────────────────────

http.route({
  pathPrefix: REQUEST_PATH,
  method: "POST",
  handler: receiveWorkflowRequest,
});

http.route({
  path: "/clerk-users-webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const event = await validateRequest(request);
    if (!event) {
      return new Response("Invalid webhook signature", { status: 400 });
    }

    switch (event.type) {
      case "user.created":
      case "user.updated":
        await ctx.runMutation(internal.users.upsertFromClerk, {
          data: event.data,
        });
        break;
      case "user.deleted": {
        const clerkUserId = event.data.id;
        if (clerkUserId) {
          await ctx.runMutation(internal.users.deleteFromClerk, {
            clerkUserId,
          });
        }
        break;
      }
      case "organizationMembership.created":
      case "organizationMembership.updated": {
        const memberData = event.data;
        const memberClerkUserId = memberData.public_user_data?.user_id;
        const memberOrgId = memberData.organization?.id;
        if (!memberClerkUserId || !memberOrgId) {
          console.error("Malformed organizationMembership webhook payload", { type: event.type });
          return new Response("Missing membership identifiers", { status: 400 });
        }
        const pubData = memberData.public_user_data;
        await ctx.runMutation(internal.orgMembers.upsertMembership, {
          orgId: memberOrgId,
          clerkUserId: memberClerkUserId,
          role: memberData.role ?? "org:member",
          userData: pubData ? {
            firstName: pubData.first_name ?? undefined,
            lastName: pubData.last_name ?? undefined,
            imageUrl: pubData.image_url ?? undefined,
            identifier: pubData.identifier ?? undefined,
          } : undefined,
        });
        break;
      }
      case "organizationMembership.deleted": {
        const deletedData = event.data;
        const deletedClerkUserId = deletedData.public_user_data?.user_id;
        const deletedOrgId = deletedData.organization?.id;
        if (!deletedClerkUserId || !deletedOrgId) {
          console.error("Malformed organizationMembership.deleted webhook payload", { type: event.type });
          return new Response("Missing membership identifiers", { status: 400 });
        }
        await ctx.runMutation(internal.orgMembers.deleteMembership, {
          orgId: deletedOrgId,
          clerkUserId: deletedClerkUserId,
        });
        break;
      }
    }

    return new Response(null, { status: 200 });
  }),
});

async function validateRequest(
  req: Request
): Promise<WebhookEvent | null> {
  const secret = process.env.CLERK_WEBHOOK_SECRET;
  if (!secret) {
    console.error("Missing CLERK_WEBHOOK_SECRET environment variable");
    return null;
  }

  const payloadString = await req.text();
  const svixId = req.headers.get("svix-id");
  const svixTimestamp = req.headers.get("svix-timestamp");
  const svixSignature = req.headers.get("svix-signature");

  if (!svixId || !svixTimestamp || !svixSignature) {
    console.error("Missing svix headers");
    return null;
  }

  const wh = new Webhook(secret);
  try {
    return wh.verify(payloadString, {
      "svix-id": svixId,
      "svix-timestamp": svixTimestamp,
      "svix-signature": svixSignature,
    }) as unknown as WebhookEvent;
  } catch (error) {
    console.error("Webhook verification failed:", error);
    return null;
  }
}

export default http;
