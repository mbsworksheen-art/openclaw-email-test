import nodemailer from "nodemailer";

export function createMailer(smtpConfig, loopConfig) {
  const authConfig = smtpConfig.auth;
  if (!authConfig || !authConfig.user || !authConfig.pass) {
    throw new Error('[Mailer] smtp.auth.user 和 smtp.auth.pass 不能为空');
  }

  const from = loopConfig.mailbox?.send || loopConfig.defaultFrom;
  if (!from) {
    throw new Error('[Mailer] mailbox.send 或 defaultFrom 不能为空');
  }

  console.log('[Create Mailer with configurations]:', { ...smtpConfig, auth: { user: authConfig.user, pass: authConfig.pass ? '***' : '(empty)' }, from });

  const transporter = nodemailer.createTransport({
    host: smtpConfig.host,
    port: smtpConfig.port,
    secure: smtpConfig.secure,
    auth: {
      user: authConfig.user,
      pass: authConfig.pass
    }
  });

  const sendMail = async ({ to, subject, text, attachments }) => {
    if (!to) {
      console.error("[Webhook Router] sendMail: 未指定收件人，设置 SMTP_TO 环境变量");
      return false;
    }

    const headers = {
      [loopConfig.headerName]: loopConfig.headerValue,
      "Auto-Submitted": "auto-replied"
    };

    // Add profile identifier if available (multi-profile mode)
    if (loopConfig.profileId) {
      headers["X-oc-email-channel-Profile"] = loopConfig.profileId;
    }

    const mailOptions = {
      from,
      to,
      subject,
      text,
      headers
    };

    // Add attachments if provided
    if (attachments && Array.isArray(attachments) && attachments.length > 0) {
      mailOptions.attachments = attachments;
      console.log(`[Mailer] 发送邮件，包含 ${attachments.length} 个附件`);
    }

    await transporter.sendMail(mailOptions);

    return true;
  };

  return {
    sendMail
  };
}
