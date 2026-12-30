import { createTransport } from 'nodemailer';

export interface Mailer {
  send(mail: { to: string; subject: string; text: string }): Promise<void>;
}

/** Sends through any email service that offers SMTP. */
export function smtpMailer(url: string, from: string): Mailer {
  const transport = createTransport(url);
  return { send: async (mail) => { await transport.sendMail({ from, ...mail }); } };
}

/** For trying the app on your own computer: shows the email in the terminal. */
export const terminalMailer: Mailer = {
  send: async ({ to, subject, text }) => console.log(`\n--- Email to ${to}: ${subject} ---\n${text}\n---\n`),
};
