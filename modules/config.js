import path from "path";
import { execSync } from "child_process";
import * as fs from "fs";

function toBool(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true";
}

function toNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function resolveOpenclawMjsPath() {
  try {
    const cmd = execSync("where openclaw.cmd", { shell: true, encoding: "utf8" })
      .trim()
      .split("\n")[0]
      .trim();
    return path.join(path.dirname(cmd), "node_modules", "openclaw", "openclaw.mjs");
  } catch {
    return null;
  }
}

export function loadConfig(baseDir) {
  const smtpPort = toNumber(process.env.SMTP_PORT, 465);

  return {
    openclaw: {
      gateway: (process.env.OPENCLAW_GATEWAY || "http://127.0.0.1:18789").replace(/\/$/, ""),
      hooksToken: process.env.OPENCLAW_HOOKS_TOKEN || "oc-email-channel-internal-token",
      agentId: process.env.OPENCLAW_AGENT_ID || "main",
      openclawMjsPath: resolveOpenclawMjsPath()
    },
    smtp: {
      host: process.env.SMTP_HOST || "smtp.gmail.com",
      port: smtpPort,
      secure: smtpPort === 465,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      defaultTo: process.env.SMTP_TO || ""
    },
    imap: {
      host: process.env.IMAP_HOST,
      port: toNumber(process.env.IMAP_PORT, 993),
      user: process.env.IMAP_USER,
      pass: process.env.IMAP_PASS,
      tls: toBool(process.env.IMAP_TLS, true),
      boxName: process.env.IMAP_BOX || "INBOX",
      allowedSenders: (process.env.IMAP_ALLOWED_SENDERS || "")
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
      skipOld: toBool(process.env.IMAP_SKIP_OLD, true),
      maxAgeMinutes: toNumber(process.env.IMAP_MAX_AGE_MINUTES, 60),
      stateFile: path.join(baseDir, "imap-state.json")
    },
    loop: {
      headerName: (process.env.IMAP_LOOP_HEADER_NAME || "x-oc-email-channel-auto-reply").toLowerCase(),
      headerValue: process.env.IMAP_LOOP_HEADER_VALUE || "1",
      ignoreAutoSubmitted: toBool(process.env.IMAP_IGNORE_AUTO_SUBMITTED, true)
    }
  };
}

export function getConfigDebug(config) {
  return {
    SMTP_HOST: config.smtp.host || "(未设置)",
    SMTP_PORT: String(config.smtp.port || "(未设置)"),
    SMTP_USER: config.smtp.user || "(未设置)",
    SMTP_PASS: config.smtp.pass ? "***已设置***" : "(未设置)",
    SMTP_TO: config.smtp.defaultTo || "(未设置)",
    IMAP_HOST: config.imap.host || "(未设置)",
    IMAP_PORT: String(config.imap.port || "(未设置)"),
    IMAP_USER: config.imap.user || "(未设置)",
    IMAP_PASS: config.imap.pass ? "***已设置***" : "(未设置)",
    IMAP_BOX: config.imap.boxName || "INBOX",
    IMAP_TLS: String(config.imap.tls),
    IMAP_ALLOWED_SENDERS: config.imap.allowedSenders.join(",") || "(未设置)",
    IMAP_SKIP_OLD: String(config.imap.skipOld),
    IMAP_MAX_AGE_MINUTES: String(config.imap.maxAgeMinutes),
    IMAP_LOOP_HEADER_NAME: config.loop.headerName,
    IMAP_LOOP_HEADER_VALUE: config.loop.headerValue,
    IMAP_IGNORE_AUTO_SUBMITTED: String(config.loop.ignoreAutoSubmitted)
  };
}

/**
 * Load multi-profile configuration from JSON files
 * - mail-profiles.json: Provider templates (unchanging)
 * - mail-secrets.json: User credentials (user-specific)
 * 
 * Returns {baseConfig, profilesPath, secretsPath} for use with MailProfileManager
 * If MAIL_PROFILES_FILE env var not set, falls back to single profile mode
 */
export function loadProfilesConfig(baseDir) {
  const profilesPath = process.env.MAIL_PROFILES_FILE || path.join(baseDir, "mail-profiles.json");
  const secretsPath = process.env.MAIL_SECRETS_FILE || path.join(baseDir, "mail-secrets.json");
  
  // Check if template file exists
  if (!fs.existsSync(profilesPath)) {
    console.warn(`Profiles template file not found: ${profilesPath}, falling back to single-profile mode`);
    return {
      mode: "single",
      baseConfig: loadConfig(baseDir)
    };
  }

  // Check if secrets file exists
  if (!fs.existsSync(secretsPath)) {
    console.warn(`Secrets file not found: ${secretsPath}, multi-profile mode requires user configuration`);
    console.log(`Please create ${secretsPath} from mail-secrets.json.example and fill in your credentials`);
    return {
      mode: "single",
      baseConfig: loadConfig(baseDir)
    };
  }

  try {
    // Just validate the files can be parsed
    const profilesContent = fs.readFileSync(profilesPath, "utf-8");
    JSON.parse(profilesContent);
    
    const secretsContent = fs.readFileSync(secretsPath, "utf-8");
    JSON.parse(secretsContent);
    
    return {
      mode: "multi",
      profilesPath: profilesPath,
      secretsPath: secretsPath,
      baseConfig: {
        openclaw: {
          gateway: (process.env.OPENCLAW_GATEWAY || "http://127.0.0.1:18789").replace(/\/$/, ""),
          hooksToken: process.env.OPENCLAW_HOOKS_TOKEN || "oc-email-channel-internal-token",
          agentId: process.env.OPENCLAW_AGENT_ID || "main",
          openclawMjsPath: resolveOpenclawMjsPath()
        }
      }
    };
  } catch (err) {
    console.error(`Failed to load profiles config: ${err.message}, falling back to single mode`);
    return {
      mode: "single",
      baseConfig: loadConfig(baseDir)
    };
  }
}
