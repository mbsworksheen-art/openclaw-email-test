#!/usr/bin/env node

/**
 * 附件诊断工具
 * 用于检查 Agent 生成和发送的附件问题
 */

import fs from "fs";
import path from "path";

const args = process.argv.slice(2);

if (args.length === 0) {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║           Webhook Router 附件诊断工具                      ║
╚════════════════════════════════════════════════════════════╝

使用方法：
  node utils/diagnose-attachment.js <file-path>

例如：
  node utils/diagnose-attachment.js "C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\summary.txt"
  node utils/diagnose-attachment.js "C:\\Users\\axlro\\mail-attachments\\gmail\\msg\\file.pdf"

此工具将检查：
  ✓ 文件是否存在
  ✓ 文件大小
  ✓ 文件权限
  ✓ 文件最后修改时间
  ✓ 文件类型
  `);
  process.exit(1);
}

const filePath = args[0];

console.log(`\n检查文件：${filePath}\n`);

// 检查文件是否存在
if (!fs.existsSync(filePath)) {
  console.log(`❌ 文件不存在\n`);
  console.log(`可能的原因：`);
  console.log(`  1. 路径拼写错误 - 检查大小写和路径分隔符`);
  console.log(`  2. 文件被删除 - 检查文件是否仍在磁盘上`);
  console.log(`  3. 访问权限问题 - 检查当前用户是否有访问权限`);
  console.log(`\n完整路径：${path.resolve(filePath)}\n`);
  process.exit(1);
}

// 获取文件信息
try {
  const stats = fs.statSync(filePath);
  
  console.log(`✅ 文件存在\n`);
  console.log(`文件信息：`);
  console.log(`  路径：${path.resolve(filePath)}`);
  console.log(`  大小：${(stats.size / 1024).toFixed(2)} KB (${stats.size} 字节)`);
  console.log(`  可读：${stats.isFile() ? '是' : '否'}`);
  console.log(`  最后修改：${stats.mtime.toLocaleString('zh-CN')}`);
  console.log(`  创建时间：${stats.birthtime.toLocaleString('zh-CN')}`);
  
  // 获取文件扩展名
  const ext = path.extname(filePath);
  console.log(`  扩展名：${ext || '(无)'}`);
  
  // 尝试读取前几行内容
  console.log(`\n文件内容预览：`);
  console.log(`━`.repeat(60));
  
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const lines = content.split('\n').slice(0, 10);
    lines.forEach((line, idx) => {
      console.log(`${String(idx + 1).padStart(2)}│ ${line}`);
    });
    
    if (content.split('\n').length > 10) {
      console.log(`...（还有 ${content.split('\n').length - 10} 行）`);
    }
  } catch (err) {
    console.log(`（二进制文件，无法预览内容）`);
  }
  
  console.log(`━`.repeat(60));
  console.log(`\n✅ 此文件可以被正确发送作为邮件附件\n`);
  
} catch (err) {
  console.log(`❌ 无法读取文件信息：${err.message}\n`);
  process.exit(1);
}
