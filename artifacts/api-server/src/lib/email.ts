import type { ReunionFee, AddOnPurchase } from "@workspace/db";
import { logger } from "./logger";
import { feeApplies, computeFeeAmount, isDinnerFee } from "./fees";
import { hydrateAddOns, isAddOn } from "./addOns";
import type { PublicRecipient } from "./paymentRecipients/validation";

const BREVO_API_KEY = process.env.BREVO_API_KEY ?? null;

interface AttendeeInfo {
  addOns?: AddOnPurchase[] | null;
  name: string;
  shirtSize: string | null;
  dietaryRestrictions?: string | null;
  age?: number | null;
  includeDinner?: boolean | null;
  includeShirt?: boolean | null;
}

interface ReunionInfo {
  name: string;
  startDate: string; // ISO YYYY-MM-DD
  endDate: string; // ISO YYYY-MM-DD
  fees: ReunionFee[];
  /** Freshly resolved owner-approved recipient. Only "approved" shows pay instructions. */
  recipient: Omit<PublicRecipient, "paymentInstructions"> & { paymentInstructions?: string | null };
}

export interface SendConfirmationEmailParams {
  addOns?: AddOnPurchase[] | null;
  toEmail: string;
  toName: string;
  branchName: string;
  attendees: AttendeeInfo[];
  selectedFeeIds: number[];
  registrationId: number;
  registeredAt: Date;
  reunion: ReunionInfo;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Domains that are verified senders in Brevo — any override must belong to one of these.
export const ALLOWED_SENDER_DOMAINS = ["coppergram.com"];

/**
 * Returns the configured FROM address at call time so the value reflects
 * any process.env mutation (e.g. vi.stubEnv in tests).
 * An empty-string BREVO_FROM_EMAIL is treated as unset and falls back to
 * the hard-coded default so misconfigured environments don't slip through.
 */
export function getFromEmail(): string {
  return process.env.BREVO_FROM_EMAIL || "gigsetapp@coppergram.com";
}

/**
 * Returns true when `email` is a well-formed address whose domain is in the
 * ALLOWED_SENDER_DOMAINS allowlist (Brevo-verified sender).
 *
 * Rejects malformed addresses including:
 *  - no `@` sign
 *  - empty local part (e.g. "@coppergram.com")
 *  - multiple `@` signs (e.g. "x@coppergram.com@evil.test")
 *  - empty domain segment
 */
export function isSenderDomainAllowed(email: string): boolean {
  const parts = email.split("@");
  // Must have exactly two parts: local-part and domain.
  if (parts.length !== 2) return false;
  const [localPart, domain] = parts;
  if (!localPart || !domain) return false;
  return ALLOWED_SENDER_DOMAINS.includes(domain.toLowerCase());
}

const FROM_NAME = "Meeting Branch";

function formatDateRange(startDate: string, endDate: string): string {
  const parse = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  };
  const opts: Intl.DateTimeFormatOptions = {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
  };
  const start = parse(startDate);
  const end = parse(endDate);
  const startStr = start.toLocaleDateString("en-US", opts);
  const endSameMonth = start.getUTCMonth() === end.getUTCMonth();
  const endStr = endSameMonth
    ? String(end.getUTCDate())
    : end.toLocaleDateString("en-US", opts);
  return `${startStr}–${endStr}, ${end.getUTCFullYear()}`;
}

export function buildEmailHtml(params: SendConfirmationEmailParams): string {
  const { toName, branchName, attendees, selectedFeeIds, registrationId, registeredAt, reunion } =
    params;
  const people = hydrateAddOns(reunion.fees, selectedFeeIds, attendees);
  const purchaseLabel = (p: AddOnPurchase) => `${p.label}${p.choices.length ? ` (${p.choices.map(c => `${c.groupLabel}: ${c.valueLabel}`).join(", ")})` : ""}`;
  const feeLines = reunion.fees
    .filter((fee) => !isAddOn(fee) && feeApplies(fee, selectedFeeIds))
    .map((fee) => ({ label: fee.label, amount: computeFeeAmount(fee, attendees) }))
    .filter((line) => line.amount > 0);
  for (const p of params.addOns ?? []) feeLines.push({ label: `${purchaseLabel(p)} — household`, amount: p.unitPriceCents / 100 });
  for (const a of people) for (const p of a.addOns) feeLines.push({ label: `${purchaseLabel(p)} — ${a.name}`, amount: p.unitPriceCents / 100 });
  const totalFee = feeLines.reduce((sum, line) => sum + line.amount, 0);
  const dateRange = formatDateRange(reunion.startDate, reunion.endDate);
  const formattedDate = registeredAt.toLocaleString("en-US", {
    timeZone: "America/Chicago",
    dateStyle: "full",
    timeStyle: "short",
  });
  // Only the owner-approved, server-resolved destination is ever rendered.
  const r = reunion.recipient;
  const approved = r.status === "approved" && !!(r.paymentHandle || r.paymentUrl);
  const zelle =
    r.status === "approved" && r.zelleContact
      ? { name: r.zelleRecipientName ? escapeHtml(r.zelleRecipientName) : null, contact: escapeHtml(r.zelleContact) }
      : null;
  // Zelle has no payment link: payers send from their own banking app.
  const zelleBlock = zelle
    ? `<p style="margin:16px 0 4px;color:#166534;font-size:14px;font-weight:600;">Or pay with Zelle</p>
                    <p style="margin:0;color:#4b5563;font-size:13px;">In your own bank's app, send to ${zelle.name ? `<strong>${zelle.name}</strong> at ` : ""}<strong>${zelle.contact}</strong>.${zelle.name ? " Check the recipient name before you send." : ""}</p>`
    : "";
  // Owner-written plain text: escaped first, then line breaks become <br>.
  const notes = r.status === "approved" && r.paymentInstructions?.trim() ? r.paymentInstructions.trim() : null;
  const notesHtml = notes ? escapeHtml(notes).replace(/\r?\n/g, "<br>") : null;
  const notesBlock = notesHtml
    ? `<p style="margin:16px 0 4px;color:#166534;font-size:14px;font-weight:600;">Special payment instructions</p>
                    <p style="margin:0;color:#4b5563;font-size:13px;text-align:left;">${notesHtml}</p>`
    : "";
  const payHandle = approved ? escapeHtml(r.paymentHandle ?? "the link below") : "";
  const payUrl = approved && r.paymentUrl ? escapeHtml(r.paymentUrl) : null;

  const hasDinner = reunion.fees.some((f) => feeApplies(f, selectedFeeIds) && isDinnerFee(f));
  const attendeeRows = people
    .map(
      (a, i) => `
      <tr style="background:${i % 2 === 0 ? "#f9fafb" : "#ffffff"}">
        <td style="padding:10px 16px;border-bottom:1px solid #e5e7eb;">${escapeHtml(a.name)}</td>
        <td style="padding:10px 16px;border-bottom:1px solid #e5e7eb;text-align:center;">${a.addOns.map(p => escapeHtml(`${purchaseLabel(p)} — $${(p.unitPriceCents / 100).toFixed(2)}`)).join("<br>") || "—"}</td>
        <td style="padding:10px 16px;border-bottom:1px solid #e5e7eb;">${escapeHtml(a.dietaryRestrictions || "None")}${hasDinner && a.includeDinner === false ? " (no dinner)" : ""}</td>
      </tr>`,
    )
    .join("");

  const payBlock = approved
    ? null
    : zelle
    ? `<p style="margin:0 0 4px;color:#166534;font-size:14px;font-weight:600;">Pay your reunion fees with Zelle</p>
                    <p style="margin:0;color:#4b5563;font-size:13px;">Send <strong>$${totalFee.toFixed(2)}</strong> from your own bank's app to ${zelle.name ? `<strong>${zelle.name}</strong> at ` : ""}<strong>${zelle.contact}</strong>.${zelle.name ? " Check the recipient name before you send, and" : ""} Include your name and "${escapeHtml(reunion.name)}" in the memo.</p>${notesBlock}`
    : notesHtml
    ? `<p style="margin:0 0 4px;color:#166534;font-size:14px;font-weight:600;">Payment instructions</p>
                    <p style="margin:0;color:#4b5563;font-size:13px;text-align:left;">${notesHtml}</p>`
    : `<p style="margin:0 0 4px;color:#166534;font-size:14px;font-weight:600;">Payment instructions</p>
                    <p style="margin:0;color:#4b5563;font-size:13px;">Online payment is not configured for this reunion yet (Cash App is not set up). Check the reunion page for current payment options or contact your organizers.</p>`;

  const payCta = payUrl
    ? `<a href="${payUrl}" style="display:inline-block;background:#00d632;color:#000000;font-weight:bold;font-size:16px;padding:14px 40px;border-radius:50px;text-decoration:none;">
         Pay ${payHandle}
       </a>`
    : `<p style="margin:0;color:#1f2937;font-size:20px;font-weight:bold;">${payHandle}</p>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Meeting Branch Registration Confirmation</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Georgia,serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 16px;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">

          <tr>
            <td style="background:linear-gradient(135deg,#7c3aed,#4f46e5);padding:40px 32px;text-align:center;">
              <h1 style="margin:0;color:#ffffff;font-size:28px;letter-spacing:-0.5px;">🎉 Meeting Branch</h1>
              <p style="margin:8px 0 0;color:#e0d7ff;font-size:15px;">${reunion.name} · ${dateRange}</p>
            </td>
          </tr>

          <tr>
            <td style="padding:32px;">
              <h2 style="margin:0 0 8px;color:#1f2937;font-size:20px;">You're registered, ${toName}!</h2>
              <p style="margin:0 0 24px;color:#6b7280;font-size:14px;">
                Confirmation #${registrationId} &nbsp;·&nbsp; Registered ${formattedDate} (CT)
              </p>

              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:24px;">
                <tr>
                  <td style="padding:12px 16px;background:#f5f3ff;border-radius:8px;">
                    <span style="color:#7c3aed;font-weight:bold;font-size:13px;text-transform:uppercase;letter-spacing:0.5px;">Family Branch</span><br/>
                    <span style="color:#1f2937;font-size:18px;font-weight:bold;">${branchName}</span>
                  </td>
                </tr>
              </table>

              <h3 style="margin:0 0 12px;color:#374151;font-size:15px;">Registered Attendees (${attendees.length})</h3>
              <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;margin-bottom:32px;">
                <thead>
                  <tr style="background:#f3f4f6;">
                    <th style="padding:10px 16px;text-align:left;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Name</th>
                    <th style="padding:10px 16px;text-align:center;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Add-ons</th>
                    <th style="padding:10px 16px;text-align:left;font-size:12px;color:#6b7280;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Dietary</th>
                  </tr>
                </thead>
                <tbody>${attendeeRows}</tbody>
              </table>

              ${
                totalFee > 0
                  ? `<table width="100%" cellpadding="0" cellspacing="0" style="background:#fef9ee;border:1px solid #fde68a;border-radius:8px;padding:0;margin-bottom:32px;">
                <tr>
                  <td style="padding:20px 24px;">
                    <p style="margin:0 0 4px;color:#92400e;font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;">Total Due</p>
                    <p style="margin:0 0 8px;color:#1f2937;font-size:28px;font-weight:bold;">${totalFee.toFixed(2)}</p>
                    ${feeLines
                      .map(
                        (line) =>
                           `<p style="margin:0;color:#6b7280;font-size:13px;">${escapeHtml(line.label)}: $${line.amount.toFixed(2)}</p>`,
                      )
                      .join("")}
                  </td>
                </tr>
              </table>

              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
                <tr>
                  <td align="center" style="padding:20px;background:#f0fdf4;border-radius:8px;">
                    ${payBlock ?? `<p style="margin:0 0 4px;color:#166534;font-size:14px;font-weight:600;">Pay your reunion fees</p>
                    <p style="margin:0 0 16px;color:#4b5563;font-size:13px;">Send <strong>$${totalFee.toFixed(2)}</strong> to <strong>${payHandle}</strong></p>
                    ${payCta}
                    ${zelleBlock}
                    ${notesBlock}
                    <p style="margin:12px 0 0;color:#9ca3af;font-size:11px;">Please include your name and "${reunion.name}" in the payment note</p>`}
                  </td>
                </tr>
              </table>`
                  : ""
              }

              <p style="margin:0;color:#6b7280;font-size:13px;text-align:center;">
                Questions? Contact your reunion organizer. We can't wait to see you at ${reunion.name}!
              </p>
            </td>
          </tr>

          <tr>
            <td style="background:#f9fafb;padding:20px 32px;text-align:center;border-top:1px solid #e5e7eb;">
              <p style="margin:0;color:#9ca3af;font-size:12px;">Meeting Branch · ${reunion.name}</p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendRegistrationConfirmation(
  params: SendConfirmationEmailParams,
): Promise<void> {
  if (!BREVO_API_KEY) {
    logger.warn("BREVO_API_KEY not set — skipping confirmation email");
    logger.info(
      { to: params.toEmail, registrationId: params.registrationId },
      "Would have sent registration confirmation",
    );
    return;
  }

  // Resolve the sender address at send-time so env-var changes take effect
  // without a server restart, and validate against the Brevo allowlist before
  // touching the network.
  const fromEmail = getFromEmail();
  if (!isSenderDomainAllowed(fromEmail)) {
    logger.error(
      {
        fromEmail,
        allowedDomains: ALLOWED_SENDER_DOMAINS,
        to: params.toEmail,
        registrationId: params.registrationId,
      },
      "Sender domain is not on the Brevo-verified allowlist — aborting email send to avoid bounce. " +
        "Update BREVO_FROM_EMAIL to a verified domain.",
    );
    return;
  }

  const payload = {
    sender: { name: FROM_NAME, email: fromEmail },
    to: [{ email: params.toEmail, name: params.toName }],
    subject: `You're registered for ${params.reunion.name}! 🎉`,
    htmlContent: buildEmailHtml(params),
  };

  try {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "accept": "application/json",
        "api-key": BREVO_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const body = await res.text();
      logger.error(
        { status: res.status, body, to: params.toEmail },
        "Brevo API error sending confirmation email",
      );
    } else {
      const data = (await res.json()) as { messageId?: string };
      logger.info(
        { messageId: data.messageId, to: params.toEmail },
        "Confirmation email sent via Brevo",
      );
    }
  } catch (err) {
    logger.error({ err, to: params.toEmail }, "Failed to send confirmation email via Brevo");
  }
}

export interface PaymentConfirmation {
  toEmail: string;
  toName: string;
  reunionName: string;
  receiptId: number;
  registrationId: number;
  amountCents: number;
  balanceCents: number;
  receivedDate: string;
  method: string;
}

export function buildPaymentConfirmationHtml(p: PaymentConfirmation): string {
  const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;
  return `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#202020">
    <h1>Payment received</h1>
    <p>Hello ${escapeHtml(p.toName)},</p>
    <p>An organizer recorded your payment for <strong>${escapeHtml(p.reunionName)}</strong>.</p>
    <p>Registration #${p.registrationId} · Receipt #${p.receiptId}</p>
    <p><strong>Amount applied to this registration: ${dollars(p.amountCents)}</strong></p>
    <p>Payment date: ${escapeHtml(p.receivedDate)}<br>Method: ${escapeHtml(p.method.replace(/_/g, " "))}</p>
    <p><strong>Remaining balance: ${dollars(p.balanceCents)}</strong></p>
    <p>This balance includes any chip-in attached to your registration and reflects the balance when this confirmation was prepared. Separately billed branch fees are not included.</p>
    <p>Thank you! If anything looks incorrect, please contact your event organizer.</p>
  </div>`;
}

/** Fail explicitly; caller logs delivery failure without undoing recorded money. */
export async function sendPaymentConfirmation(p: PaymentConfirmation): Promise<void> {
  const key = process.env.BREVO_API_KEY;
  if (!key) throw new Error("Payment confirmation not sent: BREVO_API_KEY is missing");
  const fromEmail = getFromEmail();
  if (!isSenderDomainAllowed(fromEmail)) throw new Error("Payment confirmation sender domain is not approved");
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: { accept: "application/json", "api-key": key, "content-type": "application/json" },
    body: JSON.stringify({
      sender: { name: FROM_NAME, email: fromEmail },
      to: [{ email: p.toEmail, name: p.toName }],
      subject: `Payment received — ${p.reunionName}`,
      htmlContent: buildPaymentConfirmationHtml(p),
    }),
  });
  if (!response.ok) throw new Error(`Payment confirmation provider returned ${response.status}`);
  logger.info({ receiptId: p.receiptId, registrationId: p.registrationId }, "Payment confirmation accepted by email provider");
}
