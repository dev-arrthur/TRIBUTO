import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';

/**
 * Google Workspace SMTP restricted to Google's official endpoint. The CRM never
 * accepts an arbitrary SMTP hostname from a browser request (no SSRF).
 * App Passwords only; ordinary account passwords must never be stored here.
 */
export function createWorkspaceTransport(config) {
  if (config?.provider !== 'workspace' || config.host !== 'smtp.gmail.com' || config.port !== 465
    || !/^[a-z0-9._%+-]+@maximumcontabil\.com\.br$/i.test(config.user || '')
    || typeof config.password !== 'string' || !/^[a-z]{16}$/i.test(config.password)) {
    throw new Error('Configuração segura de Google Workspace ausente.');
  }
  return nodemailer.createTransport({
    host: 'smtp.gmail.com', port: 465, secure: true,
    requireTLS: true, connectionTimeout: 12000, greetingTimeout: 12000,
    socketTimeout: 20000, pool: false,
    auth: { user: config.user, pass: config.password },
    tls: { minVersion: 'TLSv1.2', servername: 'smtp.gmail.com', rejectUnauthorized: true },
  });
}

export async function sendWorkspaceEmail(config, message) {
  const transport = createWorkspaceTransport(config);
  try {
    const result = await transport.sendMail({
      from: config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      replyTo: config.replyTo || undefined,
      headers: message.headers || undefined,
      disableUrlAccess: true,
      disableFileAccess: true,
    });
    if (!result?.accepted?.some(address => message.to.includes(address))) {
      const error = new Error('Google Workspace não aceitou o destinatário.');
      error.retryable = false;
      throw error;
    }
    // SMTP success means accepted by Google's server, not delivered/read.
    return randomUUID();
  } finally {
    transport.close();
  }
}

export async function verifyWorkspace(config) {
  const transport = createWorkspaceTransport(config);
  try {
    await transport.verify();
    return true;
  } finally {
    transport.close();
  }
}
