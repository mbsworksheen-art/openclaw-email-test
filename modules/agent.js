import { execFile } from "child_process";

function sanitizeMessage(str) {
  if (!str) return "";
  // 移除 null 字节和其他危险的控制字符
  return str.replace(/\0/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim();
}

/**
 * 解析 Agent 回复中的附件指令
 * 格式：在回复文本后面添加：
 * ===ATTACHMENTS===
 * /path/to/file1.txt
 * /path/to/file2.pdf
 * ===END===
 * 
 * @param {string} replyText - Agent 原始回复文本
 * @returns {Object} { text: "...", attachments: [...] }
 */
function parseAgentReplyWithAttachments(replyText) {
  const attachmentMarkerStart = "===ATTACHMENTS===";
  const attachmentMarkerEnd = "===END===";
  
  const startIdx = replyText.indexOf(attachmentMarkerStart);
  if (startIdx === -1) {
    // 没有附件标记，返回原文本
    console.log("[Agent] 检测到 Agent 未在回复中指定附件（未找到 ===ATTACHMENTS=== 标记）");
    return {
      text: replyText,
      attachments: []
    };
  }
  
  // 提取正文部分
  const text = replyText.substring(0, startIdx).trim();
  
  // 提取附件路径部分
  const attachmentStart = startIdx + attachmentMarkerStart.length;
  const endIdx = replyText.indexOf(attachmentMarkerEnd, attachmentStart);
  
  if (endIdx === -1) {
    console.warn("[Agent] 附件标记不完整（缺少 ===END===），忽略附件指令");
    return {
      text: replyText,
      attachments: []
    };
  }
  
  const attachmentSection = replyText.substring(attachmentStart, endIdx);
  const attachmentPaths = attachmentSection
    .split("\n")
    .map(line => line.trim())
    .filter(line => line.length > 0 && !line.startsWith("#"));
  
  // 转换为 nodemailer 附件格式
  const attachments = attachmentPaths.map(filePath => ({
    path: filePath
  }));
  
  console.log(`[Agent] 成功解析 ${attachments.length} 个要发送的附件:`);
  attachments.forEach((att, idx) => {
    console.log(`  [${idx + 1}] ${att.path}`);
  });
  
  return {
    text,
    attachments
  };
}

function pickAgentReplyText(obj) {
  if (!obj) return "";
  if (typeof obj === "string") return obj.trim();

  const payloads = obj?.result?.payloads;
  if (Array.isArray(payloads)) {
    for (const item of payloads) {
      if (typeof item === "string" && item.trim()) return item.trim();
      if (typeof item?.text === "string" && item.text.trim()) return item.text.trim();
      if (typeof item?.content === "string" && item.content.trim()) return item.content.trim();
    }
  }

  const fallbacks = [obj?.reply, obj?.result?.text, obj?.text, obj?.message];
  for (const value of fallbacks) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function extractAgentReplyText(stdout) {
  const raw = (stdout || "").trim();
  if (!raw) return "";

  try {
    const parsed = JSON.parse(raw);
    return pickAgentReplyText(parsed);
  } catch {
    // ignore
  }

  const firstBrace = raw.indexOf("{");
  const lastBrace = raw.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const candidate = raw.slice(firstBrace, lastBrace + 1);
    try {
      const parsed = JSON.parse(candidate);
      return pickAgentReplyText(parsed);
    } catch {
      // ignore
    }
  }

  return raw;
}

export async function runAgentReply({ openclawMjsPath, message, agentId = "main" }, context = {}) {
  // 如果有附件信息，可以在这里进行额外处理
  // context.attachments 包含附件的完整信息（内容、路径等）
  // 当前逻辑：附件信息已在 message 中（由 event-handler 追加），agent 可以直接读取
  
  if (context.attachments && context.attachments.length > 0) {
    console.log(`[Agent] 可用附件: ${context.attachments.map(a => a.filename).join(", ")}`);
  }

  return await new Promise((resolve) => {
    if (!openclawMjsPath) {
      console.error("[Webhook Router] 无法定位 openclaw.mjs");
      resolve(null);
      return;
    }

    // 清理 message 以移除 null 字节和控制字符
    const cleanMessage = sanitizeMessage(message);
    if (!cleanMessage) {
      console.error("[Webhook Router] 清理后的 message 为空");
      resolve(null);
      return;
    }

    execFile(
      process.execPath,
      [openclawMjsPath, "agent", "--agent", agentId, "--message", cleanMessage, "--json"],
      { encoding: "utf8" },
      (err, stdout) => {
        if (err) {
          console.error("[Webhook Router] agent CLI 错误:", err.message, "\nstderr:", err.stderr);
          resolve(null);
          return;
        }

        const replyText = extractAgentReplyText(stdout);
        if (!replyText) {
          console.error("[Webhook Router] agent 返回内容缺少可发送文本");
          resolve(null);
          return;
        }

        // 解析附件指令
        const { text, attachments } = parseAgentReplyWithAttachments(replyText);
        
        resolve({
          text,
          attachments
        });
      }
    );
  });
}
