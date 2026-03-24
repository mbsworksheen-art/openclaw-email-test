# 解决方案：Agent 未正确发送附件

## 问题现象
用户报告 Agent 回复"文件已整理为摘要，见附件：A16Z-AI-Analysis-Summary.txt"，但实际没有发送附件。

## 根本原因
Agent 在邮件中**提到了**附件，但没有按照系统规定的格式指定要发送的附件。

系统需要 Agent 使用特定的标记来指定附件：
```
===ATTACHMENTS===
C:\absolute\path\to\file.txt
===END===
```

## 解决方案

### 方案A：等待 Agent 看到新的指示（推荐）

我们已经改进了系统，现在自动在每条发送给 Agent 的邮件末尾添加【回复格式说明】。

**步骤：**
1. 重启 oc-email-channel 服务
2. 再发一次邮件给 Agent，要求生成文件并发送附件
3. Agent 这次应该能看到清晰的格式说明

重启命令：
```powershell
cd c:\Users\axলro\.openclaw\workspace\hooks\oc-email-channel
Stop-Process -Name node -Force -ErrorAction SilentlyContinue
node ./router.js
```

### 方案B：手动检查和诊断

如果 Agent 已经生成了文件但没有指定附件，可以手动检查：

1. **运行快速诊断**
   ```powershell
   cd c:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel
   node utils/quick-diagnose.js
   ```
   这会检查系统是否正确配置。

2. **查找 Agent 生成的文件**
   
   默认位置：
   - `C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\`
   
   其他可能位置（如果 Agent 使用了自定义路径）：
   - `C:\Users\axlro\workspace\temp\`
   - Agent 指定的其他位置

3. **检查文件是否存在**
   ```powershell
   node utils/diagnose-attachment.js "C:\path\to\your\file.txt"
   ```

4. **手动发送邮件带附件**
   
   如果文件确实存在，可以从系统的 API 手动发送。

### 方案C：强化 Agent 的提示词

用户可以在邮件中明确要求 Agent 使用特定格式：

```
请分析这份数据并生成报告。
完成后，按照以下格式回复我：

---
我的分析结果：
[分析内容]

===ATTACHMENTS===
C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\report.txt
===END===

重要：不要忘记 ===ATTACHMENTS=== 标记！
---
```

## 改进清单

### ✅ 已完成
- [x] event-handler.js 在每条邮件中添加【回复格式说明】
- [x] agent.js 改进日志输出，清晰显示检测到的附件
- [x] 创建 diagnose-attachment.js 诊断工具
- [x] 创建 quick-diagnose.js 快速诊断脚本
- [x] 更新 ATTACHMENT_GUIDE.md 故障排查部分

### 🔄 后续可能的改进
- [ ] 支持更灵活的文件指定格式（例如文件名匹配）
- [ ] Agent 工具集成（让 Agent 直接调用"发送附件"工具）
- [ ] 自动文件查找（根据文件名自动查找）
- [ ] Web 界面查看和管理附件

## 使用诊断工具

### 快速诊断（检查整个系统）
```powershell
node utils/quick-diagnose.js
```

输出示例：
```
✅ Node.js 版本: v18.0.0
✅ 文件存在: modules/mailer.js
✅ mailer.js 支持附件
✅ agent.js 有附件解析
...
🎉 所有检查通过！系统应该正常工作。
```

### 单文件诊断（检查特定文件）
```powershell
node utils/diagnose-attachment.js "C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\summary.txt"
```

输出示例：
```
✅ 文件存在

文件信息：
  路径：C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\summary.txt
  大小：2.50 KB (2560 字节)
  可读：是
  最后修改：2026-03-23 14:30:22

...（文件内容预览）...

✅ 此文件可以被正确发送作为邮件附件
```

## 日志监控

启动 oc-email-channel 后，查看控制台日志中是否出现以下信息：

### 正常情况
```
[Webhook Router] 处理事件: agentReply
[Webhook Router] 处理附件...
[Agent] 成功解析 2 个要发送的附件:
  [1] C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\file1.txt
  [2] C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\file2.pdf
[Mailer] 发送邮件，包含 2 个附件
[Webhook Router] agent 回复包含 2 个附件
```

### 异常情况
```
[Agent] 检测到 Agent 未在回复中指定附件（未找到 ===ATTACHMENTS=== 标记）
```

如果看到这条日志，说明 Agent 没有按照格式指定附件。

## 下一步

1. **立即行动**：重启服务并重新发送邮件给 Agent
2. **如果仍不见效**：运行 `utils/quick-diagnose.js` 诊断系统
3. **如有文件**：运行 `utils/diagnose-attachment.js` 检查文件
4. **最后手段**：直接向 Agent 提出强化的指示

有任何问题，请参考 [ATTACHMENT_GUIDE.md](ATTACHMENT_GUIDE.md)。
