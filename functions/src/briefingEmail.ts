import * as nodemailer from 'nodemailer';
import { escapeHtml } from './helpers';

export interface BriefingTaskSummary {
  title: string;
  scheduledTime?: string | null;
  scheduledDate?: string | null;
}

export interface BuildMorningBriefingEmailInput {
  headlineTitle: string;
  metricName: string;
  todayStr: string;
  yesterdayDoneCount: number;
  todayOpen: BriefingTaskSummary[];
  overdueOpenCount: number;
  upcomingOpen: BriefingTaskSummary[];
  appUrl?: string;
}

export interface BuiltMorningBriefingEmail {
  subject: string;
  text: string;
  html: string;
}

/**
 * Validates a recipient email address and rejects header-injection characters (CR/LF).
 */
export function isValidRecipientEmail(email: string): boolean {
  const trimmed = (email || '').trim();
  if (!trimmed || trimmed.length > 254) return false;
  if (/[\r\n]/.test(trimmed)) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

/**
 * H1 (Decision 2A): Resolves the morning briefing email recipient strictly from
 * a verified Firebase Auth record/token. Ignores any client-editable profile fields.
 */
export function resolveVerifiedBriefingRecipient(
  authRecord: { email?: string | null; emailVerified?: boolean | null } | null | undefined
): string | null {
  if (!authRecord || authRecord.emailVerified !== true) return null;
  const email = typeof authRecord.email === 'string' ? authRecord.email.trim() : '';
  if (!email || !isValidRecipientEmail(email)) return null;
  return email;
}

/**
 * H1: Monotonic delivery-date guard preventing timezone-oscillation quota abuse
 * (e.g. toggling between UTC+14 and UTC-11 to trigger repeated sends in the same day).
 */
export function hasBriefingBeenSentForDate(lastSentDate: unknown, todayStr: string): boolean {
  return typeof lastSentDate === 'string' && lastSentDate >= todayStr;
}

/**
 * Builds both HTML and plain-text bodies for the daily Morning Briefing email.
 */
export function buildMorningBriefingEmail(
  input: BuildMorningBriefingEmailInput
): BuiltMorningBriefingEmail {
  const appUrl = input.appUrl || 'https://bandwidth-tasks-app.web.app';
  const safeSubject = input.headlineTitle.replace(/[\r\n]+/g, ' ').trim();

  const todaySlice = input.todayOpen.slice(0, 12);
  const upcomingSlice = input.upcomingOpen.slice(0, 8);

  const todayListHtml =
    todaySlice.length === 0
      ? '<p style="color:#5f6368;">No tasks scheduled yet for today.</p>'
      : `<ul>${todaySlice
          .map(
            (t) =>
              `<li><strong>${escapeHtml(String(t.title || 'Task'))}</strong>${
                t.scheduledTime ? ` (${escapeHtml(String(t.scheduledTime))})` : ''
              }</li>`
          )
          .join('')}</ul>`;

  const upcomingListHtml =
    upcomingSlice.length === 0
      ? ''
      : `<h3>Coming Up (Next 3 Days)</h3><ul>${upcomingSlice
          .map(
            (t) =>
              `<li>${escapeHtml(String(t.title || 'Task'))} — ${escapeHtml(
                String(t.scheduledDate || '')
              )}</li>`
          )
          .join('')}</ul>`;

  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;color:#1f1f1f;">
      <h2 style="margin-bottom:4px;">${escapeHtml(safeSubject)}</h2>
      <p style="color:#5f6368;margin-top:0;">${escapeHtml(input.metricName)} Daily Morning Briefing · ${escapeHtml(input.todayStr)}</p>
      <h3>Yesterday's Recap</h3>
      <p>You completed <strong>${input.yesterdayDoneCount}</strong> ${
        input.yesterdayDoneCount === 1 ? 'task' : 'tasks'
      } yesterday.</p>
      <h3>Today's Tasks (${input.todayOpen.length}${
        input.overdueOpenCount > 0 ? ` · ${input.overdueOpenCount} overdue` : ''
      })</h3>
      ${todayListHtml}
      ${upcomingListHtml}
      <p style="margin-top:20px;"><a href="${escapeHtml(appUrl)}" style="color:#1a73e8;font-weight:600;">Open ${escapeHtml(input.metricName)}</a></p>
    </div>
  `.trim();

  const textLines: string[] = [
    safeSubject,
    `${input.metricName} Daily Morning Briefing · ${input.todayStr}`,
    '',
    `Yesterday's Recap: You completed ${input.yesterdayDoneCount} ${
      input.yesterdayDoneCount === 1 ? 'task' : 'tasks'
    } yesterday.`,
    '',
    `Today's Tasks (${input.todayOpen.length}${
      input.overdueOpenCount > 0 ? ` · ${input.overdueOpenCount} overdue` : ''
    }):`,
  ];

  if (todaySlice.length === 0) {
    textLines.push('  - No tasks scheduled yet for today.');
  } else {
    for (const t of todaySlice) {
      textLines.push(
        `  - ${t.title || 'Task'}${t.scheduledTime ? ` (${t.scheduledTime})` : ''}`
      );
    }
  }

  if (upcomingSlice.length > 0) {
    textLines.push('', 'Coming Up (Next 3 Days):');
    for (const t of upcomingSlice) {
      textLines.push(`  - ${t.title || 'Task'} — ${t.scheduledDate || ''}`);
    }
  }

  textLines.push('', `Open ${input.metricName}: ${appUrl}`);

  return {
    subject: safeSubject,
    text: textLines.join('\n'),
    html,
  };
}

export interface SmtpSenderLike {
  sendMail: (options: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }) => Promise<unknown>;
  close?: () => void;
}

export function createGmailSmtpTransport(user: string, pass: string): SmtpSenderLike {
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    pool: true,
    auth: {
      user,
      pass,
    },
  });
}

export interface SendBriefingEmailOptions {
  to: string;
  email: BuiltMorningBriefingEmail;
  smtpTransport?: SmtpSenderLike | null;
  smtpFrom?: string;
  resendApiKey?: string;
  resendFrom?: string;
  fetchImpl?: typeof fetch;
}

export async function sendMorningBriefingEmail(
  opts: SendBriefingEmailOptions
): Promise<{ ok: boolean; provider: 'smtp' | 'resend' | 'none'; error?: string }> {
  if (!isValidRecipientEmail(opts.to)) {
    return { ok: false, provider: 'none', error: 'Invalid recipient email address' };
  }

  if (opts.smtpTransport && opts.smtpFrom) {
    try {
      await opts.smtpTransport.sendMail({
        from: opts.smtpFrom,
        to: opts.to.trim(),
        subject: opts.email.subject,
        text: opts.email.text,
        html: opts.email.html,
      });
      return { ok: true, provider: 'smtp' };
    } catch (err) {
      return {
        ok: false,
        provider: 'smtp',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (opts.resendApiKey) {
    try {
      const doFetch = opts.fetchImpl || fetch;
      const resp = await doFetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${opts.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: opts.resendFrom || 'Bandwidth <onboarding@resend.dev>',
          to: [opts.to.trim()],
          subject: opts.email.subject,
          text: opts.email.text,
          html: opts.email.html,
        }),
      });
      if (!resp.ok) {
        return {
          ok: false,
          provider: 'resend',
          error: `Resend HTTP ${resp.status}`,
        };
      }
      return { ok: true, provider: 'resend' };
    } catch (err) {
      return {
        ok: false,
        provider: 'resend',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
    ok: false,
    provider: 'none',
    error: 'No email transport configured (set SMTP_USER & SMTP_PASS secrets)',
  };
}
