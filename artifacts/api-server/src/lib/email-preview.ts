import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AccountActionKind } from './account-actions';
import { getEmailConfig } from './email-config';

export function isEmailPreviewMode(): boolean { return getEmailConfig().mode === 'preview'; }
export function isEmailAvailable(): boolean { return getEmailConfig().mode !== 'disabled'; }
function previewDirectory() { return path.resolve('../../.local/email-previews'); }
function accountPrefix(userId: string) { return createHash('sha256').update(userId).digest('hex').slice(0, 24) + '-'; }
function escapeHtml(value: string) { return value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!); }

export async function writeAccountEmail(email: string, kind: AccountActionKind, token: string, userId: string): Promise<void> {
  const config = getEmailConfig();
  if (config.mode === 'disabled') throw new Error('Email delivery is not configured.');
  const origin = new URL(process.env.APP_ORIGIN || 'http://localhost:23998');
  if (!['http:', 'https:'].includes(origin.protocol)) throw new Error('APP_ORIGIN must be an HTTP origin.');
  const link = new URL('/login', origin.origin);
  link.hash = `${kind}=${token}`;
  const title = kind === 'verify' ? 'Verify your SpeakUp email' : 'Reset your SpeakUp password';
  const expiry = kind === 'verify' ? '24 hours' : '30 minutes';
  if (config.mode === 'smtp') {
    const { default: nodemailer } = await import('nodemailer');
    const transport = nodemailer.createTransport({ host: config.host, port: config.port, secure: config.secure,
      requireTLS: true, auth: { user: config.user, pass: config.password },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
    try { await transport.sendMail({ from: config.from, to: email, subject: title,
      text: `${title}\n\n${link.href}\n\nThis link expires in ${expiry}. Ignore it if you did not request it.` }); }
    finally { transport.close(); }
    return;
  }
  const directory = previewDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const filename = `${accountPrefix(userId)}${Date.now()}-${kind}-${randomUUID()}.html`;
  await writeFile(path.join(directory, filename), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${title}</title><body style="font-family:system-ui;background:#faf8f5;color:#28231e;padding:40px"><main style="max-width:540px;margin:auto;background:white;border-radius:20px;padding:32px"><p style="color:#976b23;font-weight:700">SpeakUp · Local email preview</p><h1>${title}</h1><p>For ${escapeHtml(email)}</p><p>This link expires in ${expiry} and can be used once. Requesting a new link replaces this one.</p><p><a style="display:inline-block;background:#a86820;color:white;padding:12px 20px;border-radius:10px;text-decoration:none" href="${escapeHtml(link.href)}">${kind === 'verify' ? 'Verify email' : 'Choose a new password'}</a></p><p>If you did not request this, you can ignore it.</p><small>This development message stays on your computer. No email was sent.</small></main></body></html>`, { encoding: 'utf8', mode: 0o600 });
}

export async function deleteAccountEmailPreviews(userId: string): Promise<void> {
  const directory = previewDirectory();
  let names: string[];
  try { names = await readdir(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  for (const filename of names) {
    if (filename.startsWith(accountPrefix(userId)) && filename.endsWith('.html')) {
      await unlink(path.join(directory, filename)).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
}
