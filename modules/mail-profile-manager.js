import * as fs from 'fs';

/**
 * Manages multiple email profiles (Gmail, QQ, 163, etc.)
 * Supports runtime switching and per-profile caching
 * 
 * Architecture:
 * - mail-profiles.json: Provider templates (SMTP/IMAP hosts)
 * - mail-secrets.json: User credentials (emails and passwords)
 * - Merges both at runtime to create final profile configuration
 */
export class MailProfileManager {
  constructor(profilesJsonPath, secretsJsonPath) {
    this.profilesJsonPath = profilesJsonPath;
    this.secretsJsonPath = secretsJsonPath;
    this.templates = [];
    this.secrets = {};
    this.activeProfileId = null;
    this.mailersCache = new Map();
    this.imapCache = new Map();
  }

  /**
   * Load templates from mail-profiles.json and secrets from mail-secrets.json
   * Merges them to create final profiles
   */
  loadProfiles() {
    try {
      // Load templates (provider information)
      const templatesContent = fs.readFileSync(this.profilesJsonPath, 'utf-8');
      const templatesData = JSON.parse(templatesContent);
      this.templates = templatesData.profiles || [];
      console.log(`[MailProfileManager] Loaded ${this.templates.length} profile templates from ${this.profilesJsonPath}`);

      // Load secrets (user credentials)
      if (!fs.existsSync(this.secretsJsonPath)) {
        console.warn(`[MailProfileManager] Secrets file not found: ${this.secretsJsonPath}`);
        console.log(`[MailProfileManager] Please create mail-secrets.json from mail-secrets.json.example`);
        return false;
      }

      const secretsContent = fs.readFileSync(this.secretsJsonPath, 'utf-8');
      const secretsData = JSON.parse(secretsContent);
      this.secrets = secretsData.secrets || {};
      this.activeProfileId = templatesData.activeProfileId;

      // Fallback to first configured profile when activeProfileId is missing or invalid
      const availableProfileIds = Object.keys(this.secrets || {}).filter(id => this.templates.some(t => t.id === id));
      if (!this.activeProfileId || !availableProfileIds.includes(this.activeProfileId)) {
        if (availableProfileIds.length > 0) {
          this.activeProfileId = availableProfileIds[0];
          console.warn(`[MailProfileManager] activeProfileId 未设置或不可用，自动切换到第一个有效配置：${this.activeProfileId}`);
        } else {
          console.error('[MailProfileManager] 未找到任何有效配置项，请检查 mail-profiles.json 与 mail-secrets.json 是否匹配');
          return false;
        }
      }

      console.log(`[MailProfileManager] Loaded secrets for activeProfileId: ${this.activeProfileId}`);
      return true;
    } catch (err) {
      console.error('[MailProfileManager] Failed to load profiles:', err.message);
      return false;
    }
  }

  /**
   * Merge template and secret data to create final profile
   */
  mergeProfile(templateId) {
    const template = this.templates.find(t => t.id === templateId);
    const secret = this.secrets[templateId];

    if (!template) {
      throw new Error(`Profile template not found: ${templateId}`);
    }

    if (!secret || !secret.send || !secret.receive) {
      throw new Error(`Profile credentials not found in mail-secrets.json: ${templateId}`);
    }

    // Credentials for sending (SMTP) - matches mailbox.send
    const sendAuth = secret.send;
    // Credentials for receiving (IMAP) - matches mailbox.receive
    const receiveAuth = secret.receive;

    return {
      id: template.id,
      provider: template.provider,
      mailbox: template.mailbox || {},
      smtp: {
        ...template.smtp,
        auth: sendAuth
      },
      imap: {
        ...template.imap,
        auth: receiveAuth
      },
      loop: template.loop || {
        headerName: 'x-oc-email-channel-auto-reply',
        headerValue: '1',
        ignoreAutoSubmitted: true
      }
    };
  }

  /**
   * Get currently active profile
   */
  getActiveProfile() {
    if (!this.activeProfileId) {
      const fallback = this.templates[0]?.id;
      if (!fallback) {
        throw new Error('No active profile set, and no profile templates found');
      }
      this.activeProfileId = fallback;
      console.warn(`[MailProfileManager] activeProfileId 未设置（getActiveProfile），使用 ${fallback}`);
    }
    return this.mergeProfile(this.activeProfileId);
  }

  /**
   * Get profile by ID
   */
  getProfile(id) {
    return this.mergeProfile(id);
  }

  /**
   * Get all profiles (safe for API response, without passwords)
   */
  getAllProfiles() {
    return this.templates.map(t => {
      const secret = this.secrets[t.id];
      return {
        id: t.id,
        provider: t.provider,
        mailbox: t.mailbox || { receive: '(未配置)', send: '(未配置)' },
        isActive: t.id === this.activeProfileId,
        configured: !!secret
      };
    });
  }

  /**
   * Switch active profile and disconnect old IMAP session
   */
  async switchProfile(newProfileId) {
    const template = this.templates.find(t => t.id === newProfileId);
    if (!template) {
      throw new Error(`Profile template not found: ${newProfileId}`);
    }

    const secret = this.secrets[newProfileId];
    if (!secret) {
      throw new Error(`Profile credentials not found: ${newProfileId}`);
    }

    // Gracefully disconnect old IMAP
    if (this.imapCache.has(this.activeProfileId)) {
      const oldImap = this.imapCache.get(this.activeProfileId);
      try {
        await new Promise((resolve) => {
          oldImap.closeBox(false, () => {
            oldImap.end();
            resolve();
          });
        });
      } catch (err) {
        console.warn('[MailProfileManager] Error closing old IMAP:', err.message);
      }
      this.imapCache.delete(this.activeProfileId);
    }

    // Switch to new profile
    this.activeProfileId = newProfileId;

    // Persist to profiles.json (single source of truth)
    this.saveActiveProfile();

    const profile = this.mergeProfile(newProfileId);
    console.log(`[MailProfileManager] Switched to profile: ${newProfileId} (receive: ${profile.mailbox?.receive})`);
    return profile;
  }

  /**
   * Save activeProfileId to profiles.json file (single source of truth)
   */
  saveActiveProfile() {
    try {
      const content = fs.readFileSync(this.profilesJsonPath, 'utf-8');
      const data = JSON.parse(content);
      data.activeProfileId = this.activeProfileId;
      fs.writeFileSync(this.profilesJsonPath, JSON.stringify(data, null, 2), 'utf-8');
      console.log(`[MailProfileManager] Saved activeProfileId to mail-profiles.json: ${this.activeProfileId}`);
    } catch (err) {
      console.error('[MailProfileManager] Failed to save active profile:', err.message);
    }
  }

  /**
   * Get or create mailer for profile
   */
  buildMailer(createMailerFn, profileId = null) {
    const id = profileId || this.activeProfileId;
    if (!id) {
      throw new Error('No active profile');
    }

    const profile = this.mergeProfile(id);
    const cacheKey = `mailer:${profile.id}`;
    if (!this.mailersCache.has(cacheKey)) {
      const loopConfigWithProfile = { ...profile.loop, profileId: profile.id };
      const mailer = createMailerFn(profile.smtp, loopConfigWithProfile);
      this.mailersCache.set(cacheKey, mailer);
    }
    return this.mailersCache.get(cacheKey);
  }

  /**
   * Get or create IMAP receiver for profile
   */
  buildImap(createImapFn, profileId = null) {
    const id = profileId || this.activeProfileId;
    if (!id) {
      throw new Error('No active profile');
    }

    const profile = this.mergeProfile(id);
    const cacheKey = `imap:${profile.id}`;
    if (!this.imapCache.has(cacheKey)) {
      const imap = createImapFn(profile.imap, profile.id);
      this.imapCache.set(cacheKey, imap);
    }
    return this.imapCache.get(cacheKey);
  }

  /**
   * Test SMTP and IMAP connectivity for profile
   */
  async testProfile(profileId) {
    const profile = this.mergeProfile(profileId);

    const smtpResult = await this.testSmtp(profile.smtp);
    const imapResult = await this.testImap(profile.imap);

    return {
      profileId: profile.id,
      mailbox: profile.mailbox,
      smtp: smtpResult,
      imap: imapResult
    };
  }

  /**
   * Test SMTP connection
   */
  async testSmtp(smtpConfig) {
    try {
      const nodemailer = await import('nodemailer');
      const transporter = nodemailer.default.createTransport(smtpConfig);
      await transporter.verify();
      return { success: true, message: 'SMTP connected' };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  /**
   * Test IMAP connection
   */
  async testImap(imapConfig) {
    return new Promise((resolve) => {
      try {
        const ImapModule = require('imap');
        const Imap = ImapModule.default || ImapModule;
        const imap = new Imap(imapConfig);

        const timeout = setTimeout(() => {
          try {
            imap.end();
          } catch (e) {
            // ignore
          }
          resolve({ success: false, error: 'Connection timeout' });
        }, 5000);

        imap.on('ready', () => {
          clearTimeout(timeout);
          imap.end();
          resolve({ success: true, message: 'IMAP connected' });
        });

        imap.on('error', (err) => {
          clearTimeout(timeout);
          resolve({ success: false, error: err.message });
        });

        imap.openImap();
      } catch (err) {
        resolve({ success: false, error: err.message });
      }
    });
  }

  /**
   * Clear caches (for testing or reload)
   */
  clearCaches() {
    this.mailersCache.clear();
    this.imapCache.clear();
  }
}

export default MailProfileManager;
