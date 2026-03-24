#!/usr/bin/env node

/**
 * oc-email-channel 快速诊断脚本
 * 检查附件发送功能是否工作正常
 */

import fs from "fs";
import path from "path";
import { execSync } from "child_process";

console.log(`
╔════════════════════════════════════════════════════════════╗
║        Webhook Router 快速诊断 - 附件发送功能               ║
╚════════════════════════════════════════════════════════════╝
`);

const checks = {
  passed: 0,
  failed: 0,
  warnings: 0
};

function check(name, condition, errorMsg = "") {
  if (condition) {
    console.log(`✅ ${name}`);
    checks.passed++;
  } else {
    console.log(`❌ ${name}`);
    if (errorMsg) console.log(`   ${errorMsg}`);
    checks.failed++;
  }
}

function warn(name, message) {
  console.log(`⚠️  ${name}`);
  console.log(`   ${message}`);
  checks.warnings++;
}

// 检查环境
console.log("\n📋 环境检查\n");

check("Node.js 版本", 
  true, 
  `${process.version}`);

// 检查文件存在
console.log("\n📦 文件完整性检查\n");

const requiredFiles = [
  "modules/mailer.js",
  "modules/agent.js",
  "modules/event-handler.js",
  "modules/attachment-processor.js",
  "router.js",
  "references/ATTACHMENT_GUIDE.md"
];

requiredFiles.forEach(file => {
  const exists = fs.existsSync(path.join(process.cwd(), file));
  check(`文件存在: ${file}`, exists, `应该在 ${process.cwd()}/${file}`);
});

// 检查关键函数
console.log("\n🔍 代码检查\n");

try {
  const mailerCode = fs.readFileSync(path.join(process.cwd(), "modules/mailer.js"), "utf-8");
  check("mailer.js 支持附件", 
    mailerCode.includes("attachments"),
    "sendMail 应该处理 attachments 参数");
} catch (err) {
  warn("无法检查 mailer.js", err.message);
}

try {
  const agentCode = fs.readFileSync(path.join(process.cwd(), "modules/agent.js"), "utf-8");
  check("agent.js 有附件解析", 
    agentCode.includes("parseAgentReplyWithAttachments"),
    "应该有 parseAgentReplyWithAttachments 函数");
    
  check("agent.js 支持新返回格式", 
    agentCode.includes("{ text, attachments }"),
    "runAgentReply 应该返回包含 text 和 attachments 的对象");
} catch (err) {
  warn("无法检查 agent.js", err.message);
}

try {
  const handlerCode = fs.readFileSync(path.join(process.cwd(), "modules/event-handler.js"), "utf-8");
  check("event-handler.js 处理附件", 
    handlerCode.includes("replyAttachments"),
    "应该提取和传递 replyAttachments");
    
  check("event-handler.js 有格式说明", 
    handlerCode.includes("===ATTACHMENTS==="),
    "应该在邮件中包含附件格式说明");
} catch (err) {
  warn("无法检查 event-handler.js", err.message);
}

// 检查生成的附件目录
console.log("\n📁 生成附件目录检查\n");

const generatedAttachmentsDir = path.join(process.cwd(), "generated-attachments");
if (fs.existsSync(generatedAttachmentsDir)) {
  check("生成附件目录存在", true, generatedAttachmentsDir);
} else {
  warn("生成附件目录不存在", 
    `建议创建: ${generatedAttachmentsDir}\n   或运行: mkdir "${generatedAttachmentsDir}"`);
}

// 检查邮件附件目录
console.log("\n📧 邮件附件目录检查\n");

const mailAttachmentsDir = path.join(process.cwd(), "..", "..", "..", "mail-attachments");
if (fs.existsSync(mailAttachmentsDir)) {
  check("邮件附件目录存在", true);
  
  try {
    const profiles = fs.readdirSync(mailAttachmentsDir);
    if (profiles.length > 0) {
      console.log(`   已配置的邮箱: ${profiles.join(", ")}`);
    }
  } catch (err) {
    console.log(`   无法列出子目录: ${err.message}`);
  }
} else {
  warn("邮件附件目录不存在", 
    `应该在: ${mailAttachmentsDir}`);
}

// 总结
console.log("\n" + "=".repeat(60));
console.log(`\n诊断结果：`);
console.log(`  ✅ 通过: ${checks.passed}`);
console.log(`  ❌ 失败: ${checks.failed}`);
console.log(`  ⚠️  警告: ${checks.warnings}`);

if (checks.failed === 0 && checks.warnings === 0) {
  console.log(`\n🎉 所有检查通过！系统应该正常工作。\n`);
  process.exit(0);
} else if (checks.failed === 0) {
  console.log(`\n✅ 核心功能正常，但有一些建议可以改进。\n`);
  process.exit(0);
} else {
  console.log(`\n❌ 发现问题，请按照上面的提示进行修复。\n`);
  process.exit(1);
}
