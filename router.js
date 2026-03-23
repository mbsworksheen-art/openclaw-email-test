import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createMailer } from "./modules/mailer.js";
import { runAgentReply } from "./modules/agent.js";
import { createEventHandler } from "./modules/event-handler.js";
import { createImapReceiver } from "./modules/imap-receiver.js";
import { loadConfig, getConfigDebug, loadProfilesConfig } from "./modules/config.js";
import { MailProfileManager } from "./modules/mail-profile-manager.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.use(express.json());

// Global state
let configMode = "single"; // 'single' or 'multi'
let config = null;
let profileManager = null;
let mailer = null;
let handleEvent = null;
let imapReceiver = null;
let baseConfigMultiMode = null;  // Store base config for multi-mode to use in switch

// Load type map
const typeMap = JSON.parse(
  fs.readFileSync(path.join(__dirname, "references/types.json"), "utf8")
).types;

/**
 * Initialize single-profile mode
 */
function initSingleMode(baseDir) {
  console.log("[Router] 初始化单邮箱模式");
  config = loadConfig(baseDir);
  configMode = "single";

  mailer = createMailer(config.smtp, config.loop);

  handleEvent = createEventHandler({
    typeMap,
    openclawGateway: config.openclaw.gateway,
    hooksToken: config.openclaw.hooksToken,
    runAgentReply: async (message, context) => {
      return await runAgentReply({
        openclawMjsPath: config.openclaw.openclawMjsPath,
        message,
        agentId: config.openclaw.agentId
      }, context);
    },
    sendMail: mailer.sendMail,
    defaultRecipient: config.smtp.defaultTo
  });

  imapReceiver = createImapReceiver({
    stateFile: config.imap.stateFile,
    onMailEvent: handleEvent,
    loopConfig: config.loop,
    profileId: undefined
  });
}

/**
 * Initialize multi-profile mode
 */
function initMultiMode(profilesConfig) {
  console.log("[Router] 初始化多邮箱模式");
  configMode = "multi";
  baseConfigMultiMode = profilesConfig.baseConfig;  // Store for later use

  // Create profile manager with both template and secrets paths
  profileManager = new MailProfileManager(profilesConfig.profilesPath, profilesConfig.secretsPath);
  if (!profileManager.loadProfiles()) {
    throw new Error("Failed to load profiles");
  }

  // Get the active profile
  const activeProfile = profileManager.getActiveProfile();
  if (!activeProfile) {
    throw new Error("No active profile configured");
  }

  // Create mailer and handler
  const loopConfigWithProfile = {
    ...activeProfile.loop,
    profileId: activeProfile.id,
    mailbox: activeProfile.mailbox
  };

  mailer = createMailer(activeProfile.smtp, loopConfigWithProfile);

  handleEvent = createEventHandler({
    typeMap,
    openclawGateway: profilesConfig.baseConfig.openclaw.gateway,
    hooksToken: profilesConfig.baseConfig.openclaw.hooksToken,
    runAgentReply: async (message, context) => {
      return await runAgentReply({
        openclawMjsPath: profilesConfig.baseConfig.openclaw.openclawMjsPath,
        message,
        agentId: profilesConfig.baseConfig.openclaw.agentId
      }, context);
    },
    sendMail: mailer.sendMail,
    defaultRecipient: activeProfile.mailbox.receive
  });

  // Use per-profile state file
  const stateFile = path.join(
    path.dirname(profilesConfig.profilesPath),
    `imap-state-${activeProfile.id}.json`
  );

  imapReceiver = createImapReceiver({
    stateFile,
    onMailEvent: handleEvent,
    loopConfig: loopConfigWithProfile,
    profileId: activeProfile.id
  });
}

/**
 * Initialize app based on configuration
 */
function initializeApp() {
  try {
    const profilesConfig = loadProfilesConfig(__dirname);

    if (profilesConfig.mode === "multi") {
      initMultiMode(profilesConfig);
    } else {
      initSingleMode(__dirname);
    }

    console.log(`[Router] 应用已初始化 (${configMode} 模式)`);
  } catch (err) {
    console.error("[Router] 初始化失败:", err.message);
    process.exit(1);
  }
}

// Initialize on startup
initializeApp();

export function startImapReceiver() {
  if (configMode === "single") {
    imapReceiver.start(config.imap);
  } else if (profileManager && imapReceiver) {
    const activeProfile = profileManager.getActiveProfile();
    if (activeProfile) {
      imapReceiver.start(activeProfile.imap);
    }
  }
}

// ============================================
// HTTP Routes
// ============================================

// Health check
app.get("/health", (req, res) => res.json({ ok: true, service: "oc-email-channel" }));

// Debug endpoint
app.get("/debug/env", (req, res) => {
  const debugInfo = configMode === "single"
    ? { ...getConfigDebug(config), ...imapReceiver.getDebugState(config.imap) }
    : { mode: "multi", currentProfile: profileManager?.getActiveProfile()?.id };
  res.json(debugInfo);
});

// Main webhook endpoint
app.post("/api/webhook/:source", async (req, res) => {
  const { source } = req.params;
  const event = req.body;

  console.log(`[Webhook] Received from ${source}:`, event);
  await handleEvent(event);
  res.json({ ok: true });
});

// ============================================
// Multi-Profile Admin Endpoints
// ============================================

// List all profiles
app.get("/api/admin/mail/profiles", (req, res) => {
  if (configMode === "single") {
    return res.json({
      mode: "single",
      message: "Single-profile mode, use loadProfilesConfig to switch to multi-mode"
    });
  }

  res.json({
    mode: "multi",
    profiles: profileManager.getAllProfiles(),
    activeProfileId: profileManager.activeProfileId
  });
});

// Switch active profile
app.post("/api/admin/mail/switch", async (req, res) => {
  if (configMode === "single") {
    return res.status(400).json({ error: "Not in multi-profile mode" });
  }

  const { profileId } = req.body;
  if (!profileId) {
    return res.status(400).json({ error: "profileId required" });
  }

  try {
    const profile = await profileManager.switchProfile(profileId);

    // ① 停止旧的IMAP接收器
    if (imapReceiver && imapReceiver.stop) {
      imapReceiver.stop();
      console.log(`[Router] 旧IMAP接收器已停止`);
    }

    // ② 创建新配置
    const loopConfigWithProfile = {
      ...profile.loop,
      profileId: profile.id,
      mailbox: profile.mailbox
    };

    // ③ 重新初始化 mailer
    mailer = createMailer(profile.smtp, loopConfigWithProfile);

    // ④ 重新初始化 event handler
    handleEvent = createEventHandler({
      typeMap,
      openclawGateway: baseConfigMultiMode.openclaw.gateway,
      hooksToken: baseConfigMultiMode.openclaw.hooksToken,
      runAgentReply: async (message, context) => {
        return await runAgentReply({
          openclawMjsPath: baseConfigMultiMode.openclaw.openclawMjsPath,
          message,
          agentId: baseConfigMultiMode.openclaw.agentId
        }, context);
      },
      sendMail: mailer.sendMail,
      defaultRecipient: profile.mailbox.receive
    });

    // ⑤ 创建新的IMAP接收器（调用start()前的初始化）
    const stateFile = path.join(
      path.dirname(profileManager.profilesJsonPath),
      `imap-state-${profile.id}.json`
    );

    imapReceiver = createImapReceiver({
      stateFile,
      onMailEvent: handleEvent,
      loopConfig: loopConfigWithProfile,
      profileId: profile.id
    });

    // ⑥ 启动新的IMAP接收器，会自动关闭旧连接
    imapReceiver.start(profile.imap);

    console.log(`[Router] 已切换到Profile: ${profile.id}`);
    res.json({ ok: true, activeProfile: profile.id, message: `Switched to ${profile.id}` });
  } catch (err) {
    console.error(`[Router] Profile切换失败:`, err.message);
    res.status(400).json({ error: err.message });
  }
});

// Test profile connectivity
app.post("/api/admin/mail/test", async (req, res) => {
  if (configMode === "single") {
    return res.status(400).json({ error: "Not in multi-profile mode" });
  }

  const { profileId } = req.body;
  if (!profileId) {
    return res.status(400).json({ error: "profileId required" });
  }

  try {
    const result = await profileManager.testProfile(profileId);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Reload profiles configuration
app.post("/api/admin/mail/reload", (req, res) => {
  if (configMode === "single") {
    return res.status(400).json({ error: "Not in multi-profile mode" });
  }

  try {
    profileManager.clearCaches();
    profileManager.loadProfiles();
    
    // Reset IMAP reconnection state to allow retry after credential fix
    if (imapReceiver && imapReceiver.resetReconnect) {
      imapReceiver.resetReconnect();
      console.log("[Router] IMAP 重连计数器已重置");
    }
    
    res.json({ ok: true, message: "Profiles reloaded and IMAP reconnection reset" });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default app;
