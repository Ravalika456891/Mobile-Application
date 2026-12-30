export type QuickMartEmailTemplateKey =
  | 'welcome'
  | 'email_verification'
  | 'password_reset'
  | 'password_changed'
  | 'order_confirmation'
  | 'order_cancelled'
  | 'order_dispatched'
  | 'order_delivered'
  | 'support_update'
  | 'admin_alert'
  | 'low_stock_alert';

function escapeHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function redactSensitiveText(raw: string): string {
  return String(raw || '')
    .replace(/\b\d{12,19}\b/g, '[REDACTED]')
    .replace(/(password|cvv|otp|upi\s*pin|secret|token)\s*[:=]\s*\S+/gi, '$1=[REDACTED]');
}

export function renderQuickMartEmail(
  template: QuickMartEmailTemplateKey,
  data: Record<string, unknown>
): { subject: string; html: string; text: string } {
  const safeName = escapeHtml(data.customerName || 'Customer');
  const orderNumber = escapeHtml(data.orderNumber || data.orderId || '');
  const totalInr =
    typeof data.totalPaise === 'number' ? `₹${(data.totalPaise / 100).toFixed(2)}` : escapeHtml(data.totalInr || '');
  const reason = escapeHtml(redactSensitiveText(String(data.reason || '')));
  const summary = escapeHtml(redactSensitiveText(String(data.summary || data.message || '')));
  const actionUrl = typeof data.actionUrl === 'string' && /^https?:\/\//i.test(data.actionUrl)
    ? escapeHtml(data.actionUrl)
    : '';

  let subject = 'QuickMart Update';
  let heading = 'QuickMart Notification';
  let bodyLines: string[] = [];

  switch (template) {
    case 'welcome':
      subject = 'Welcome to QuickMart!';
      heading = `Welcome, ${safeName}!`;
      bodyLines = [
        'Your QuickMart account has been created successfully.',
        'Browse fresh groceries, smart shopping lists, and fast delivery options right from the app.',
      ];
      break;
    case 'email_verification': {
      const otpCode = typeof data.otpCode === 'string' && /^\d{6}$/.test(data.otpCode.trim())
        ? data.otpCode.trim()
        : '';
      subject = 'Verify your QuickMart email address';
      heading = 'Verify your email';
      bodyLines = [
        `Hi ${safeName}, please verify your email address using the one-time code below.`,
        otpCode ? `Your 6-digit verification code is: ${otpCode}` : '',
        'This code expires in 10 minutes and can be used only once. Never share it with anyone.',
      ].filter(Boolean);
      break;
    }
    case 'password_reset': {
      const resetToken = typeof data.resetToken === 'string' && data.resetToken.trim().length > 0
        ? escapeHtml(data.resetToken.trim())
        : '';
      subject = 'Reset your QuickMart password';
      heading = 'Password reset request';
      bodyLines = [
        `Hi ${safeName}, we received a request to reset your QuickMart password.`,
        resetToken ? `Your single-use password reset code is: ${resetToken}` : '',
        'This reset code is single-use and expires in 15 minutes.',
        'If you did not make this request, you can safely ignore this email — your password has not changed.',
      ].filter(Boolean);
      break;
    }
    case 'password_changed': {
      const changeMethod = escapeHtml(data.changeMethod || 'updated');
      subject = 'Your QuickMart password was changed';
      heading = 'Password updated';
      bodyLines = [
        `Hi ${safeName}, your QuickMart account password was successfully ${changeMethod}.`,
        'All existing sessions have been signed out for your security.',
        'If you did not make this change, contact QuickMart Support immediately.',
      ];
      break;
    }
    case 'order_confirmation':
      subject = `QuickMart Order Confirmed — #${orderNumber}`;
      heading = `Order #${orderNumber} confirmed`;
      bodyLines = [
        `Thank you for shopping with QuickMart, ${safeName}.`,
        totalInr ? `Order Total: ${totalInr}` : '',
        `Payment Method: ${escapeHtml(data.paymentMethod || 'N/A')}`,
        'You can track your order progress anytime in the Live Track tab.',
      ].filter(Boolean);
      break;
    case 'order_cancelled':
      subject = `QuickMart Order Cancelled — #${orderNumber}`;
      heading = `Order #${orderNumber} cancelled`;
      bodyLines = [
        `Hi ${safeName}, your order #${orderNumber} has been cancelled.`,
        reason ? `Reason: ${reason}` : '',
        'Any eligible prepaid refund is processed separately after verification.',
      ].filter(Boolean);
      break;
    case 'order_dispatched':
      subject = `Out for Delivery — QuickMart Order #${orderNumber}`;
      heading = `Order #${orderNumber} is on the way`;
      bodyLines = [
        `Good news, ${safeName}! Your order #${orderNumber} has been dispatched.`,
        'Open QuickMart → Live Track for status updates.',
      ];
      break;
    case 'order_delivered':
      subject = `Delivered — QuickMart Order #${orderNumber}`;
      heading = `Order #${orderNumber} delivered`;
      bodyLines = [
        `Your QuickMart order #${orderNumber} has been marked delivered.`,
        'Thank you for choosing QuickMart! Need help? Reach out via Support in the app.',
      ];
      break;
    case 'support_update':
      subject = `QuickMart Support Update — Ticket #${escapeHtml(data.ticketId || '')}`;
      heading = 'Update on your support request';
      bodyLines = [
        `Hi ${safeName}, your support request status is now ${escapeHtml(data.status || 'Updated')}.`,
        summary ? `Note: ${summary}` : '',
      ].filter(Boolean);
      break;
    case 'admin_alert':
      subject = `[QuickMart Admin] ${escapeHtml(data.title || 'Operational Alert')}`;
      heading = escapeHtml(data.title || 'Administrative Alert');
      bodyLines = [
        summary || 'A new operational event requires administrator attention.',
        orderNumber ? `Order Ref: #${orderNumber}` : '',
      ].filter(Boolean);
      break;
    case 'low_stock_alert':
      subject = `[QuickMart Inventory] Low Stock Alert — ${escapeHtml(data.productName || data.sku || 'Item')}`;
      heading = 'Low stock warning';
      bodyLines = [
        `Product: ${escapeHtml(data.productName || 'Catalog item')}`,
        data.sku ? `SKU: ${escapeHtml(data.sku)}` : '',
        typeof data.availableQty === 'number' ? `Available Stock: ${data.availableQty}` : '',
        typeof data.threshold === 'number' ? `Low-Stock Threshold: ${data.threshold}` : '',
        summary || 'Review replenishment in the Admin Portal inventory console.',
      ].filter(Boolean);
      break;
  }

  const ctaHtml = actionUrl
    ? `<p style="margin:24px 0;"><a href="${actionUrl}" style="background:#059669;color:#ffffff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:700;display:inline-block;">Open in QuickMart</a></p>`
    : '';

  const htmlBody = bodyLines.map((l) => `<p style="margin:0 0 12px;color:#334155;font-size:14px;line-height:1.55;">${l}</p>`).join('');

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
        <tr><td style="background:#059669;padding:18px 24px;color:#ffffff;font-size:20px;font-weight:800;">QuickMart</td></tr>
        <tr><td style="padding:24px;">
          <h1 style="margin:0 0 14px;color:#0f172a;font-size:20px;">${heading}</h1>
          ${htmlBody}
          ${ctaHtml}
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0 14px;">
          <p style="margin:0;color:#64748b;font-size:11px;line-height:1.45;">
            For your security, QuickMart will never ask for your password, OTP, CVV, or UPI PIN by email.
            This is an automated message — please do not reply directly with sensitive details.
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = `${heading}\n\n${bodyLines.map((l) => l.replace(/<[^>]+>/g, '')).join('\n')}${actionUrl ? `\n\nLink: ${actionUrl}` : ''}\n\nQuickMart Security Notice: Never share passwords, OTPs, CVVs, or UPI PINs by email.`;

  return { subject, html, text };
}
