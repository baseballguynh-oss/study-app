import { Resend } from "resend";

export type EmailMessage = { to: string; subject: string; text: string };

export interface EmailSender {
  send(m: EmailMessage): Promise<void>;
}

export type MemorySender = EmailSender & { sent: EmailMessage[] };

/** Sends plain-text mail through Resend. Throws on failure (without echoing the message). */
export function resendSender(apiKey: string, from: string): EmailSender {
  const client = new Resend(apiKey);
  return {
    async send(m) {
      const { error } = await client.emails.send({ from, to: m.to, subject: m.subject, text: m.text });
      if (error) throw new Error(`email send failed: ${error.name}`);
    },
  };
}

/** Development fallback. Logs only recipient and subject: the body carries capability links. */
export function consoleSender(): EmailSender {
  return {
    async send(m) {
      console.info("[email] (RESEND_API_KEY unset, not sent)", { to: m.to, subject: m.subject });
    },
  };
}

export function memorySender(): MemorySender {
  const sent: EmailMessage[] = [];
  return {
    sent,
    async send(m) {
      sent.push({ ...m });
    },
  };
}
