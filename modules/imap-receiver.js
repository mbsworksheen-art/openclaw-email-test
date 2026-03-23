import Imap from "node-imap";
import { simpleParser } from "mailparser";
import { loadImapState, persistImapState } from "./imap-state.js";
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";

function parseMailEvent(source, fallbackUid, profileId) {
  const senderEmail = (source.from?.value?.[0]?.address || "").toLowerCase();
  const from = source.from?.text || source.from?.value?.map((x) => x.address).join(", ") || "";
  const subject = source.subject || "(无主题)";
  const body = (source.text || source.html || "").toString().trim();
  const messageId = source.messageId || "";
  const mailDate = source.date ? new Date(source.date).getTime() : Date.now();
  const headers = source.headers || new Map();

  // 提取附件元数据（不包含文件内容）
  const attachments = (source.attachments || []).map(att => ({
    filename: att.filename,
    contentType: att.contentType,
    size: att.size,
    contentDisposition: att.contentDisposition
  }));

  return {
    type: "mail-incoming",
    from,
    senderEmail,
    subject,
    body,
    uid: fallbackUid,
    messageId,
    mailDate,
    headers,
    profileId,
    attachments: attachments.length > 0 ? attachments : null,
    hasAttachments: attachments.length > 0
  };
}

function getHeaderValue(headers, name) {
  if (!headers || !name) return "";
  if (typeof headers.get === "function") {
    const v = headers.get(name);
    if (v === undefined || v === null) return "";
    return String(v).trim();
  }
  return "";
}

/**
 * 清理文件名，移除或替换非法字符
 * @param {string} filename - 原始文件名
 * @returns {string} 清理后的文件名
 */
function sanitizeFilename(filename) {
  if (!filename) return "unnamed";
  
  // 移除 <> 并用 - 替换 @ 等特殊字符
  return filename
    .replace(/[<>:"/\\|?*]/g, "-")  // 移除Windows非法字符
    .replace(/@/g, "_at_")           // @ 转为 _at_
    .replace(/\s+/g, "_")            // 空格转为 _
    .substring(0, 100);              // 限制长度
}

/**
 * 保存邮件附件到磁盘
 * @param {Array} attachments - parsed.attachments (来自simpleParser)
 * @param {string} profileId - 邮件配置ID，用于组织文件夹
 * @param {string} messageId - 邮件ID，用于文件夹分组
 * @returns {Promise<Array>} 保存结果数组
 */
async function saveMailAttachments(attachments, profileId = "default", messageId = "") {
  if (!attachments || attachments.length === 0) return [];

  const baseDir = path.join(process.cwd(), "mail-attachments");
  const profileDir = path.join(baseDir, profileId);
  // ← 对messageId进行清理，防止非法字符
  const sanitizedMessageId = messageId ? sanitizeFilename(messageId) : Date.now().toString();
  const msgDir = path.join(profileDir, sanitizedMessageId);

  // 确保目录存在
  await fs.mkdir(msgDir, { recursive: true });

  const results = [];
  for (const att of attachments) {
    try {
      const randomSuffix = crypto.randomBytes(4).toString("hex");
      const safeName = `${randomSuffix}_${att.filename || "unnamed"}`;
      const filePath = path.join(msgDir, safeName);

      await fs.writeFile(filePath, att.content);

      results.push({
        filename: att.filename,
        contentType: att.contentType,
        size: att.size,
        savedPath: filePath,
        savedRelativePath: path.relative(process.cwd(), filePath),
        success: true
      });

      console.log(`[Webhook Router] 附件已保存: ${att.filename} (${att.size} bytes) → ${path.relative(process.cwd(), filePath)}`);
    } catch (err) {
      console.error(`[Webhook Router] 保存附件失败 ${att.filename}:`, err.message);
      results.push({
        filename: att.filename,
        success: false,
        error: err.message
      });
    }
  }

  return results;
}

export function createImapReceiver({ stateFile, onMailEvent, loopConfig, profileId }) {
  let imapStarted = false;
  let currentImap = null;  // ← 跟踪当前连接
  const runtimeProcessedUids = new Set();

  // Reconnection strategy
  let reconnectAttempts = 0;
  let isIntentionallyStopped = false;  // ← 标记是否故意停止
  const MAX_RECONNECT_ATTEMPTS = 3;
  const BASE_RECONNECT_DELAY = 5000; // 5 seconds
  const MAX_RECONNECT_DELAY = 300000; // 5 minutes
  let lastErrorTimestamp = null;
  let isSuspended = false;

  const allowedSenders = [];
  let skipOld = true;
  let maxAgeMinutes = 60;
  let host = "";
  let user = "";
  let pass = "";
  let port = 993;
  let tls = true;
  let boxName = "INBOX";

  const imapState = loadImapState(stateFile);
  const processedMessageIds = new Set(imapState.processedMessageIds);

  const saveState = () => {
    persistImapState(stateFile, {
      maxUid: imapState.maxUid,
      processedMessageIds: Array.from(processedMessageIds).slice(-2000)
    });
  };

  const consumeUnseenMails = (imap) => {
    imap.search(["UNSEEN"], (searchErr, results) => {
      if (searchErr) {
        console.error("[Webhook Router] IMAP 搜索未读失败:", searchErr.message);
        return;
      }
      if (!results || !results.length) return;

      const fetcher = imap.fetch(results, { bodies: "", markSeen: true });
      fetcher.on("message", (msg) => {
        let raw = "";
        let uid = null;

        msg.on("attributes", (attrs) => {
          uid = attrs?.uid || null;
        });

        msg.on("body", (stream) => {
          stream.on("data", (chunk) => {
            raw += chunk.toString("utf8");
          });
        });

        msg.once("end", async () => {
          if (uid && runtimeProcessedUids.has(uid)) return;
          if (uid) runtimeProcessedUids.add(uid);
          if (uid && uid <= imapState.maxUid) return;

          try {
            const parsed = await simpleParser(raw);
            const event = parseMailEvent(parsed, uid, profileId);

            const loopHeaderValue = getHeaderValue(event.headers, loopConfig.headerName);
            if (loopHeaderValue === String(loopConfig.headerValue)) {
              console.log("[Webhook Router] 跳过系统自动回复邮件(防循环):", {
                uid: event.uid,
                subject: event.subject,
                header: loopConfig.headerName
              });
              if (uid && uid > imapState.maxUid) {
                imapState.maxUid = uid;
                saveState();
              }
              return;
            }

            if (loopConfig.ignoreAutoSubmitted) {
              const autoSubmitted = getHeaderValue(event.headers, "auto-submitted").toLowerCase();
              if (autoSubmitted && autoSubmitted !== "no") {
                console.log("[Webhook Router] 跳过 Auto-Submitted 邮件(防循环):", {
                  uid: event.uid,
                  subject: event.subject,
                  autoSubmitted
                });
                if (uid && uid > imapState.maxUid) {
                  imapState.maxUid = uid;
                  saveState();
                }
                return;
              }
            }

            // Check for profile mismatch in multi-profile mode
            if (profileId) {
              const profileIdHeader = getHeaderValue(event.headers, "x-oc-email-channel-profile");
              if (profileIdHeader && profileIdHeader !== profileId) {
                console.log("[Webhook Router] 跳过其他配置文件的邮件(multi-profile mode):", {
                  uid: event.uid,
                  subject: event.subject,
                  expectedProfileId: profileId,
                  headerProfileId: profileIdHeader
                });
                if (uid && uid > imapState.maxUid) {
                  imapState.maxUid = uid;
                  saveState();
                }
                return;
              }
            }

            if (allowedSenders.length && !allowedSenders.includes(event.senderEmail)) {
              console.log("[Webhook Router] 跳过非白名单发件人:", event.senderEmail || "(unknown)");
              if (uid && uid > imapState.maxUid) {
                imapState.maxUid = uid;
                saveState();
              }
              return;
            }

            if (event.messageId && processedMessageIds.has(event.messageId)) {
              console.log("[Webhook Router] 跳过重复邮件(messageId):", event.messageId);
              if (uid && uid > imapState.maxUid) {
                imapState.maxUid = uid;
                saveState();
              }
              return;
            }

            if (skipOld) {
              const ageMs = Date.now() - (event.mailDate || Date.now());
              const maxAgeMs = maxAgeMinutes * 60 * 1000;
              if (ageMs > maxAgeMs) {
                console.log("[Webhook Router] 跳过旧邮件:", {
                  uid: event.uid,
                  from: event.from,
                  subject: event.subject,
                  ageMinutes: Math.floor(ageMs / 60000)
                });
                if (uid && uid > imapState.maxUid) {
                  imapState.maxUid = uid;
                  saveState();
                }
                return;
              }
            }

            console.log("[Webhook Router] 收到 IMAP 新邮件:", {
              uid: event.uid,
              from: event.from,
              subject: event.subject
            });

            console.log("[Webhook Router] 邮件解析结果:", parsed.attachments ? `包含 ${parsed.attachments.length} 个附件` : "无附件");

            // 保存附件并记录路径
            let attachmentPaths = [];
            if (parsed.attachments && parsed.attachments.length > 0) {
              const saveResults = await saveMailAttachments(
                parsed.attachments,
                profileId,
                event.messageId
              );
              // saveResults = [{filename, success, savedRelativePath}, ...]
              event.attachmentsSaved = saveResults;
              // 收集成功保存的附件路径
              attachmentPaths = saveResults
                .filter(r => r.success)
                .map(r => ({
                  filename: r.filename,
                  contentType: r.contentType,
                  size: r.size,
                  path: r.savedRelativePath,
                  absolutePath: r.savedPath
                }));
            }

            // 添加附件路径到event，便于Agent处理
            event.attachmentPaths = attachmentPaths;

            await onMailEvent(event);

            if (event.messageId) processedMessageIds.add(event.messageId);
            if (uid && uid > imapState.maxUid) imapState.maxUid = uid;
            saveState();
          } catch (err) {
            console.error("[Webhook Router] 解析/处理 IMAP 邮件失败:", err.message || err);
            if (uid && uid > imapState.maxUid) {
              imapState.maxUid = uid;
              saveState();
            }
          }
        });
      });

      fetcher.once("error", (err) => {
        console.error("[Webhook Router] IMAP 拉取邮件失败:", err.message);
      });
    });
  };

  const start = (imapConfig) => {
    // ① 如果已经有连接，先关闭旧连接
    if (currentImap) {
      console.log("[Webhook Router] 检测到现存IMAP连接，正在关闭...");
      isIntentionallyStopped = true;
      try {
        currentImap.destroy();
      } catch (err) {
        console.warn("[Webhook Router] 关闭旧连接失败:", err.message);
      }
      currentImap = null;
      imapStarted = false;
      reconnectAttempts = 0;  // ← 重置重连计数
      isSuspended = false;
    }

    host = imapConfig.host;
    const imapAuth = imapConfig.auth;
    if (!imapAuth || !imapAuth.user || !imapAuth.pass) {
      throw new Error('[IMAP] imap.auth.user 和 imap.auth.pass 不能为空');
    }
    user = imapAuth.user;
    pass = imapAuth.pass;
    port = imapConfig.port;
    tls = imapConfig.tls;
    boxName = imapConfig.boxName || "INBOX";
    skipOld = imapConfig.skipOld !== false ? true : false;  // Default to true
    maxAgeMinutes = imapConfig.maxAgeMinutes || 60;  // Default to 60 minutes

    allowedSenders.length = 0;
    for (const sender of imapConfig.allowedSenders || []) {
      allowedSenders.push(String(sender).toLowerCase());
    }

    if (imapConfig.stateFile && imapConfig.stateFile !== stateFile) {
      stateFile = imapConfig.stateFile;
    }

    if (!host || !user || !pass) {
      console.log("[Webhook Router] IMAP 未配置，跳过邮件接收（需设置 IMAP_HOST/IMAP_USER/IMAP_PASS）");
      return;
    }

    // ② 允许重新启动
    imapStarted = true;
    isIntentionallyStopped = false;
    reconnectAttempts = 0;  // ← 新连接重置计数

    const connect = () => {
      // ③ 如果已故意停止，不要重连
      if (isIntentionallyStopped) {
        console.log("[Webhook Router] IMAP 已故意停止，放弃重连");
        return;
      }

      const imap = new Imap({
        user,
        password: pass,
        host,
        port,
        tls,
        keepalive: true,
        tlsOptions: { rejectUnauthorized: false }
      });

      currentImap = imap;  // ← 记录当前连接

      imap.once("ready", () => {
        reconnectAttempts = 0; // Reset on successful connection
        isSuspended = false;
        console.log(`[Webhook Router] IMAP 已连接: ${host}:${port}, box=${boxName}`);
        imap.openBox(boxName, false, (openErr, box) => {
          if (openErr) {
            console.error("[Webhook Router] 打开邮箱失败:", openErr.message);
            return;
          }
          if (skipOld && imapState.maxUid === 0) {
            const baseline = Math.max((box?.uidnext || 1) - 1, 0);
            imapState.maxUid = baseline;
            saveState();
            console.log(`[Webhook Router] 已建立收件基线 UID=${baseline}，历史邮件将跳过`);
          }
          consumeUnseenMails(imap);
        });
      });

      imap.on("mail", () => {
        consumeUnseenMails(imap);
      });

      imap.on("error", (err) => {
        lastErrorTimestamp = Date.now();
        console.error("[Webhook Router] IMAP 连接错误 (第 " + (reconnectAttempts + 1) + " 次尝试):", err.message);
        
        // Check if it's a credential error (4 consecutive failures = likely auth issue)
        if (reconnectAttempts > 3 && err.message.includes("Failure")) {
          isSuspended = true;
          console.error("[Webhook Router] 🚨 检测到认证失败，IMAP 已暂停。请检查凭证后通过 API /api/admin/mail/reload 重置。");
        }
      });

      imap.on("end", () => {
        // ④ 如果已故意停止或被新连接替代，不要重连
        if (isIntentionallyStopped || imap !== currentImap) {
          console.log("[Webhook Router] 旧IMAP连接已关闭，不重连");
          return;
        }

        if (isSuspended) {
          console.warn("[Webhook Router] IMAP 已暂停，跳过重连（认证失败）");
          return;
        }

        reconnectAttempts++;
        
        if (reconnectAttempts > MAX_RECONNECT_ATTEMPTS) {
          console.error(`[Webhook Router] ⚠️ IMAP 重连失败超过 ${MAX_RECONNECT_ATTEMPTS} 次，停止尝试。请手动检查并通过 reload API 重启。`);
          imapStarted = false;
          return;
        }

        const delay = Math.min(
          BASE_RECONNECT_DELAY * Math.pow(1.5, reconnectAttempts - 1),
          MAX_RECONNECT_DELAY
        );
        const delaySeconds = Math.round(delay / 1000);

        console.log(`[Webhook Router] IMAP 连接结束，${delaySeconds}秒后重连 (第 ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} 次) [Host: ${host}]`);
        setTimeout(connect, delay);
      });

      imap.connect();
    };

    connect();
  };

  const getDebugState = (imapConfig) => {
    const imapAuth = imapConfig.auth || { user: '(未设置)', pass: '' };
    return {
      IMAP_HOST: imapConfig.host || "(未设置)",
      IMAP_PORT: String(imapConfig.port || "(未设置)"),
      IMAP_USER: imapAuth.user || "(未设置)",
      IMAP_PASS: imapAuth.pass ? "***已设置***" : "(未设置)",
      IMAP_BOX: imapConfig.boxName || imapConfig.box || "INBOX",
      IMAP_TLS: String(imapConfig.tls),
      IMAP_ALLOWED_SENDERS: (imapConfig.allowedSenders || []).join(",") || "(未设置)",
      IMAP_SKIP_OLD: String(imapConfig.skipOld),
      IMAP_MAX_AGE_MINUTES: String(imapConfig.maxAgeMinutes),
      IMAP_STATE_MAX_UID: imapState.maxUid,
      IMAP_STATE_IDS: processedMessageIds.size,
      RECONNECT_STATUS: isSuspended ? "暂停(认证失败)" : `尝试 ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}`,
      LAST_ERROR_AT: lastErrorTimestamp ? new Date(lastErrorTimestamp).toISOString() : "(无)",
      CURRENT_CONNECTION: currentImap ? "已连接" : "未连接",
      INTENTIONALLY_STOPPED: isIntentionallyStopped
    };
  };

  // ← 新增：停止IMAP连接的方法
  const stop = () => {
    console.log("[Webhook Router] 正在停止IMAP接收器...");
    isIntentionallyStopped = true;
    imapStarted = false;
    reconnectAttempts = 0;
    
    if (currentImap) {
      try {
        currentImap.destroy();
        currentImap = null;
        console.log("[Webhook Router] IMAP连接已关闭");
      } catch (err) {
        console.error("[Webhook Router] 关闭IMAP连接失败:", err.message);
      }
    }
  };

  return { start, stop, getDebugState, resetReconnect: () => { reconnectAttempts = 0; isSuspended = false; } };
}

export { saveMailAttachments };
