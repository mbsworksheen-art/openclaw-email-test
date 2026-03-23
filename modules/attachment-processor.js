import fs from "fs/promises";
import path from "path";

/**
 * 读取和解析附件内容
 * @param {Array} attachmentPaths - 附件路径数组
 * @returns {Promise<Array>} 附件内容数组
 */
export async function processAttachments(attachmentPaths) {
  if (!attachmentPaths || attachmentPaths.length === 0) {
    return [];
  }

  const processed = [];

  for (const att of attachmentPaths) {
    try {
      const content = await readAttachmentContent(att.absolutePath, att.contentType);
      
      processed.push({
        filename: att.filename,
        contentType: att.contentType,
        size: att.size,
        path: att.path,
        absolutePath: att.absolutePath,
        content: content,
        preview: generatePreview(content, att.contentType, 500) // 前500字符预览
      });
    } catch (err) {
      console.error(`[Attachment Processor] 读取附件失败 ${att.filename}:`, err.message);
      processed.push({
        filename: att.filename,
        contentType: att.contentType,
        size: att.size,
        path: att.path,
        absolutePath: att.absolutePath,
        error: err.message
      });
    }
  }

  return processed;
}

/**
 * 根据文件类型读取内容
 */
async function readAttachmentContent(filePath, contentType) {
  // 普通文本类型
  if (isTextFile(contentType)) {
    const content = await fs.readFile(filePath, "utf-8");
    return content;
  }

  // 二进制文件，返回 base64
  if (isBinaryFile(contentType)) {
    const buffer = await fs.readFile(filePath);
    return {
      type: "binary",
      base64: buffer.toString("base64"),
      mimeType: contentType
    };
  }

  // 其他格式尝试作为文本读取
  try {
    const content = await fs.readFile(filePath, "utf-8");
    return content;
  } catch {
    // 如果无法作为文本读取，返回二进制标记
    const buffer = await fs.readFile(filePath);
    return {
      type: "binary",
      base64: buffer.toString("base64"),
      mimeType: contentType,
      note: "Binary file - content shown as base64"
    };
  }
}

/**
 * 判断是否为文本文件
 */
function isTextFile(contentType) {
  if (!contentType) return false;
  
  const textTypes = [
    "text/plain",
    "text/html",
    "text/css",
    "text/javascript",
    "application/json",
    "application/xml",
    "text/xml",
    "text/csv",
    "application/javascript",
    "text/markdown"
  ];
  
  return textTypes.some(t => contentType.toLowerCase().startsWith(t));
}

/**
 * 判断是否为二进制文件（需要特殊处理）
 */
function isBinaryFile(contentType) {
  if (!contentType) return false;
  
  const binaryTypes = [
    "application/pdf",
    "application/vnd.openxml",  // XLSX, DOCX等
    "application/vnd.ms-excel",  // XLS
    "application/msword",        // DOC
    "image/",
    "video/",
    "audio/"
  ];
  
  const lower = contentType.toLowerCase();
  return binaryTypes.some(t => lower.includes(t));
}

/**
 * 清理字符串中的控制字符
 */
function sanitizeContent(str) {
  if (!str) return "";
  // 移除 null 字节和其他危险的控制字符，用空格替换
  return str.replace(/\0/g, "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ");
}

/**
 * 生成预览文本
 */
function generatePreview(content, contentType, maxLength = 500) {
  if (!content) return "";
  
  // 二进制文件只返回元数据
  if (typeof content === "object" && content.type === "binary") {
    return `[Binary file: ${content.mimeType || "unknown"}] (Preview not available)`;
  }
  
  // 文本内容截断
  if (typeof content === "string") {
    // 清理控制字符
    const cleaned = sanitizeContent(content);
    if (cleaned.length > maxLength) {
      return cleaned.substring(0, maxLength) + "\n...[内容已截断]";
    }
    return cleaned;
  }
  
  return "";
}

/**
 * 生成附件描述，供Agent参考
 */
export function generateAttachmentSummary(attachments) {
  if (!attachments || attachments.length === 0) {
    return "";
  }

  let summary = "\n\n--- 邮件附件信息 ---\n";
  summary += `附件数量: ${attachments.length}\n\n`;

  for (const att of attachments) {
    // 清理文件名和其他字段
    const cleanFilename = sanitizeContent(att.filename || "未知");
    const cleanContentType = sanitizeContent(att.contentType || "未知");
    const cleanPath = sanitizeContent(att.path || "未知");
    const cleanAbsolutePath = sanitizeContent(att.absolutePath || "未知");
    
    summary += `📎 ${cleanFilename}\n`;
    summary += `   类型: ${cleanContentType}\n`;
    summary += `   大小: ${formatFileSize(att.size)}\n`;
    summary += `   相对路径: ${cleanPath}\n`;
    summary += `   绝对路径: ${cleanAbsolutePath}\n`;
    
    if (att.error) {
      const cleanError = sanitizeContent(att.error);
      summary += `   ❌ 读取错误: ${cleanError}\n`;
    } else if (att.preview) {
      const cleanPreview = sanitizeContent(att.preview);
      summary += `   内容预览:\n`;
      summary += cleanPreview.split("\n").map(line => `   ${line}`).join("\n");
      summary += "\n";
    }
    
    summary += "\n";
  }

  return summary;
}

/**
 * 格式化文件大小
 */
function formatFileSize(bytes) {
  if (!bytes) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + " " + sizes[i];
}
