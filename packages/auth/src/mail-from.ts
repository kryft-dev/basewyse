/** The SMTP_FROM in .env.example. Copied unchanged, mail would claim to come from example.com. */
export const EXAMPLE_MAIL_FROM = "Basewyse <basewyse@example.com>";

/** Domains reserved for examples (RFC 2606): no real mail comes from them. */
const EXAMPLE_DOMAINS = ["example.com", "example.org", "example.net"];

/**
 * Throws when production would send sign-in and invite emails from no address, or from an
 * example one that mail servers reject or bin as spam. Outside production anything goes: `vp run
 * dev` and the tests send to Mailpit.
 */
export function checkMailFrom(from: string | undefined, nodeEnv: string | undefined) {
  if (nodeEnv !== "production") {
    return;
  }
  const value = from?.trim() ?? "";
  const address = /<([^>]*)>/.exec(value)?.[1] ?? value;
  const domain = address.includes("@") ? address.slice(address.lastIndexOf("@") + 1) : "";
  const fix =
    'Set it in .env to the address sign-in emails come from, such as SMTP_FROM="Basewyse ' +
    '<basewyse@your-domain.com>", one your SMTP server may send as, and start again.';
  if (!value) {
    throw new Error(`SMTP_FROM is not set, so sign-in emails would have no sender. ${fix}`);
  }
  if (!domain.trim()) {
    throw new Error(`SMTP_FROM is "${value}", which has no email address in it. ${fix}`);
  }
  const lower = domain.trim().toLowerCase();
  if (EXAMPLE_DOMAINS.some((example) => lower === example || lower.endsWith(`.${example}`))) {
    throw new Error(
      `SMTP_FROM is still an example address (${address.trim()}), so sign-in emails would ` +
        `bounce or land in spam. ${fix}`,
    );
  }
}
