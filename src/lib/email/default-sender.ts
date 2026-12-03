import "server-only";
import { env } from "@/lib/env";
import { consoleSender, resendSender, type EmailSender } from "./sender";

/** Resend when RESEND_API_KEY is set, otherwise log recipient and subject only. */
export function getEmailSender(): EmailSender {
  return env.RESEND_API_KEY ? resendSender(env.RESEND_API_KEY, env.EMAIL_FROM) : consoleSender();
}
