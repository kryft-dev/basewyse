import type { MagicLinkMail } from "@basewyse/auth";
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";

let transport: Transporter | undefined;

// Email goes out over plain SMTP so self-hosters bring their own server (ADR 0005).
function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT ?? 587);
    const user = process.env.SMTP_USER;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST ?? "localhost",
      port,
      secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465,
      auth: user ? { user, pass: process.env.SMTP_PASS ?? "" } : undefined,
    });
  }
  return transport;
}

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
<a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 22px;border-radius:22px;background:#F2542D;color:#FFFFFF;font-weight:600;text-decoration:none">Sign in</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:rgba(20,20,22,.58)">If you did not ask for this, ignore this email.</p>
</div></body></html>`,
  });
}
