// Runs once when the server starts, before it takes any request. Refuses to start with settings
// that would be unsafe in production, with a message that says what to change.
import { checkAuthSecret, checkMailFrom } from "@basewyse/auth";
import { definePlugin } from "nitro";

export default definePlugin(() => {
  try {
    checkAuthSecret(process.env.BETTER_AUTH_SECRET, process.env.NODE_ENV);
    checkMailFrom(process.env.SMTP_FROM, process.env.NODE_ENV);
  } catch (error) {
    console.error(`\nBasewyse cannot start: ${error instanceof Error ? error.message : error}\n`);
    process.exit(1);
  }
});
