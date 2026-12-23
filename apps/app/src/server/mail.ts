import type { InvitationMail, InvoiceReminderMail } from "@basewyse/api";
import { invoicePortalPath } from "@basewyse/api";
import type {
  ClientRequestReminderMail,
  DocumentReminderMail,
  InvoiceDeliveryMail,
} from "@basewyse/api";
import type { MagicLinkMail } from "@basewyse/auth";
import nodemailer from "nodemailer";
import type { SendMailOptions, Transporter } from "nodemailer";
import { z } from "zod";

let transport: Transporter | undefined;
let workerTransport: Transporter | undefined;

// Email goes out over plain SMTP so self-hosters bring their own server (ADR 0005).
function createTransport(timeouts?: { connectionTimeout: number; socketTimeout: number }) {
  const port = Number(process.env.SMTP_PORT ?? 587);
  const user = process.env.SMTP_USER;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST ?? "localhost",
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
    auth: user ? { user, pass: process.env.SMTP_PASS ?? "" } : undefined,
    ...timeouts,
  });
}

const getTransport = () => (transport ??= createTransport());

/**
 * The link in the email opens our own sign-in page rather than Better Auth's verify endpoint,
 * so a mail scanner that follows links cannot use up the one-time token before the person does.
 */
export function landingLink(verifyUrl: string) {
  const url = new URL(verifyUrl);
  url.pathname = "/sign-in/link";
  return url.toString();
}

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export async function sendMagicLinkEmail({ email, url }: MagicLinkMail) {
  const link = landingLink(url);
  await getTransport().sendMail({
    from: process.env.SMTP_FROM ?? "Basewyse <basewyse@localhost>",
    to: email,
    subject: "Your Basewyse sign-in link",
    text: `Sign in to Basewyse:\n\n${link}\n\nThe link works once, for 15 minutes. If you did not ask for it, ignore this email.`,
    html: `<!doctype html><html><body style="margin:0;padding:32px;background:#F6F5F1;font-family:Geist,Helvetica,Arial,sans-serif;color:#141416">
<div style="max-width:440px;margin:0 auto;padding:32px;border-radius:28px;background:#FFFFFF">
<p style="margin:0 0 8px;font-size:22px;font-weight:700;letter-spacing:-0.02em">Sign in to Basewyse</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:rgba(20,20,22,.7)">The link works once, for 15 minutes.</p>
<a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 22px;border-radius:22px;background:#141416;color:#FFFFFF;font-weight:600;text-decoration:none">Sign in</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:rgba(20,20,22,.58)">If you did not ask for this, ignore this email.</p>
</div></body></html>`,
  });
}

/** "CEO", "CEO and CFO", "Developer, Designer and Editor". */
const listed = (names: ReadonlyArray<string>) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

/**
 * The invite email (CONTEXT.md, Invite). Its link opens the invite page, which shows what the
 * invite is for and accepts it only when the person says so, so a mail scanner that follows
 * links cannot spend it.
 */
export async function sendInvitationEmail(mail: InvitationMail, instance: string) {
  const link = `${instance}/invite?token=${encodeURIComponent(mail.token)}`;
  const as = mail.companyName
    ? `to see ${mail.companyName}'s projects, invoices and conversations`
    : mail.roles.length > 0
      ? `as ${listed(mail.roles)}`
      : "";
  const days = Math.max(1, Math.round((mail.expiresAt.getTime() - Date.now()) / 86_400_000));
  const heading = `Join ${mail.workspaceName}`;
  const line = `${mail.invitedByName} invited you to ${mail.workspaceName}${as ? ` ${as}` : ""}.`;
  await getTransport().sendMail({
    from: process.env.SMTP_FROM ?? "Basewyse <basewyse@localhost>",
    to: mail.email,
    subject: `${mail.invitedByName} invited you to ${mail.workspaceName}`,
    text: `${line}\n\nAccept the invite:\n\n${link}\n\nThe link works once, for ${days} days. If you did not expect it, ignore this email.`,
    html: `<!doctype html><html><body style="margin:0;padding:32px;background:#F6F5F1;font-family:Geist,Helvetica,Arial,sans-serif;color:#141416">
<div style="max-width:440px;margin:0 auto;padding:32px;border-radius:28px;background:#FFFFFF">
<p style="margin:0 0 8px;font-size:22px;font-weight:700;letter-spacing:-0.02em">${escapeHtml(heading)}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:rgba(20,20,22,.7)">${escapeHtml(line)}</p>
<a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 22px;border-radius:22px;background:#141416;color:#FFFFFF;font-weight:600;text-decoration:none">Accept the invite</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:rgba(20,20,22,.58)">The link works once, for ${days} days. If you did not expect it, ignore this email.</p>
</div></body></html>`,
  });
}

/** "$4,800.00" in the invoice's currency. */
const owed = (minor: number, currency: string) => {
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(minor / 10 ** digits);
};

/**
 * A reminder to a client of what is still owed on an invoice (`invoice.remind`). Its link opens
 * the invoice in their portal, where they sign in as usual.
 */
export async function sendInvoiceReminderEmail(mail: InvoiceReminderMail, instance: string) {
  const link = new URL(invoicePortalPath(mail.invoiceId, mail.workspaceId), instance).toString();
  const amount = owed(mail.dueMinor, mail.currency);
  const due = mail.dueOn
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(new Date(`${mail.dueOn}T00:00:00Z`))
    : null;
  const heading = `${mail.label}: ${amount} still owed`;
  const line = `A reminder from ${mail.workspaceName}: ${amount} is still owed on ${mail.label} for ${mail.companyName}${due ? `, which was due on ${due}` : ""}.`;
  await getTransport().sendMail({
    from: process.env.SMTP_FROM ?? "Basewyse <basewyse@localhost>",
    to: mail.to,
    subject: `Reminder: ${mail.label} from ${mail.workspaceName}`,
    text: `${line}\n\nSee the invoice and how to pay:\n\n${link}\n\nIf you have already paid, thank you, and please ignore this email.\n\n${mail.sentByName}, ${mail.workspaceName}`,
    html: `<!doctype html><html><body style="margin:0;padding:32px;background:#F6F5F1;font-family:Geist,Helvetica,Arial,sans-serif;color:#141416">
<div style="max-width:440px;margin:0 auto;padding:32px;border-radius:28px;background:#FFFFFF">
<p style="margin:0 0 8px;font-size:22px;font-weight:700;letter-spacing:-0.02em">${escapeHtml(heading)}</p>
<p style="margin:0 0 24px;font-size:15px;line-height:1.5;color:rgba(20,20,22,.7)">${escapeHtml(line)}</p>
<a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 22px;border-radius:22px;background:#141416;color:#FFFFFF;font-weight:600;text-decoration:none">See the invoice</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:rgba(20,20,22,.58)">If you have already paid, thank you, and please ignore this email. ${escapeHtml(mail.sentByName)}, ${escapeHtml(mail.workspaceName)}</p>
</div></body></html>`,
  });
}

const smtpError = z.object({
  responseCode: z.number().optional(),
  code: z.string().optional(),
  originalCode: z.string().optional(),
  syscall: z.string().optional(),
  timeoutType: z.string().optional(),
});

export async function sendInvoiceDeliveryEmail(
  mail: InvoiceDeliveryMail,
  instance: string,
): Promise<void | "unconfirmed"> {
  const link = new URL(invoicePortalPath(mail.invoiceId, mail.workspaceId), instance).toString();
  const line = `${mail.workspaceName} issued invoice ${mail.label}. Sign in to the client portal to see it.`;
  return sendTrackedMail({
    from: process.env.SMTP_FROM ?? "Basewyse <basewyse@localhost>",
    to: mail.to,
    messageId: `<invoice-${mail.deliveryId}@basewyse.invalid>`,
    subject: `Invoice ${mail.label} from ${mail.workspaceName}`,
    text: `${line}\n\nOpen invoice:\n\n${link}`,
    html: `<!doctype html><html><body style="margin:32px;font-family:Geist,Helvetica,Arial,sans-serif;color:#141416">
<p>${escapeHtml(line)}</p>
<p><a href="${escapeHtml(link)}">Open invoice</a></p>
</body></html>`,
  });
}

export async function sendClientRequestReminderEmail(
  mail: ClientRequestReminderMail,
  instance: string,
): Promise<void | "unconfirmed"> {
  const link = new URL("/portal", instance);
  link.searchParams.set("workspaceId", mail.workspaceId);
  const line = `${mail.workspaceName} is waiting for you to complete a request in your portal.`;
  return sendTrackedMail({
    from: process.env.SMTP_FROM ?? "Basewyse <basewyse@localhost>",
    to: mail.to,
    messageId: `<request-${mail.deliveryId}@basewyse.invalid>`,
    subject: `A request from ${mail.workspaceName} is waiting`,
    text: `${line}\n\nOpen the portal:\n\n${link}`,
    html: `<!doctype html><html><body style="margin:32px;font-family:Geist,Helvetica,Arial,sans-serif;color:#141416">
<p>${escapeHtml(line)}</p>
<p><a href="${escapeHtml(link.toString())}">Open the portal</a></p>
</body></html>`,
  });
}

export async function sendDocumentReminderEmail(
  mail: DocumentReminderMail,
  instance: string,
): Promise<void | "unconfirmed"> {
  const link = new URL(`${mail.client ? "/portal" : ""}/documents/${mail.documentId}`, instance);
  if (mail.client) {
    link.searchParams.set("workspaceId", mail.workspaceId);
  }
  const line = `${mail.workspaceName} is waiting for your signature on a document.`;
  return sendTrackedMail({
    from: process.env.SMTP_FROM ?? "Basewyse <basewyse@localhost>",
    to: mail.to,
    messageId: `<document-${mail.deliveryId}@basewyse.invalid>`,
    subject: `A document from ${mail.workspaceName} is waiting for your signature`,
    text: `${line}\n\nOpen the document:\n\n${link}`,
    html: `<!doctype html><html><body style="margin:32px;font-family:Geist,Helvetica,Arial,sans-serif;color:#141416">
<p>${escapeHtml(line)}</p>
<p><a href="${escapeHtml(link.toString())}">Open the document</a></p>
</body></html>`,
  });
}

async function sendTrackedMail(options: SendMailOptions): Promise<void | "unconfirmed"> {
  workerTransport ??= createTransport({ connectionTimeout: 10_000, socketTimeout: 20_000 });
  try {
    await workerTransport.sendMail(options);
  } catch (error) {
    const { data: smtp } = smtpError.safeParse(error);
    const refused =
      (smtp?.responseCode !== undefined && smtp.responseCode >= 400 && smtp.responseCode < 600) ||
      ["EAUTH", "EDNS", "EENVELOPE", "ETLS"].includes(smtp?.code ?? "") ||
      smtp?.originalCode === "ECONNREFUSED" ||
      smtp?.syscall === "connect" ||
      ["CONNECT_TIMEOUT", "GREETING_TIMEOUT", "UPGRADE_TIMEOUT"].includes(smtp?.timeoutType ?? "");
    if (refused) {
      throw error;
    }
    return "unconfirmed";
  }
}
