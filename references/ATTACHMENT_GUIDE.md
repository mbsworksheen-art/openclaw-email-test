# 邮件附件发送指南

## 概述

oc-email-channel 现在支持 Agent 在邮件回复中发送附件文件。

## 使用方法

### 1. Agent 中指定要发送的附件

在 Agent 的回复中，使用以下格式指定要发送的附件：

```
[您的回复内容]

===ATTACHMENTS===
/absolute/path/to/file1.txt
/absolute/path/to/file2.pdf
===END===
```

### 例子

#### 用户邮件：
> "请把邮件内容整理成一份 txt 文件发给我"

#### Agent 的处理流程：
1. 收到邮件和用户指令
2. 根据邮件内容生成 txt 文件，保存到 `generated-attachments` 文件夹
3. 在回复中包含此格式：
   ```
   我已经为您整理了内容，请查附件。
   
   ===ATTACHMENTS===
   C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\summary.txt
   ===END===
   ```
4. 系统自动解析并发送附件

## 技术细节

### 附件路径要求

- **必须是绝对路径**（Windows: `C:\...` 或 Linux: `/...`）
- 路径必须是有效的，文件必须存在
- 不支持相对路径

### 支持的文件类型

理论上支持所有文件类型（txt, pdf, docx, xlsx, jpg, png, zip 等）

### 单个邮件最多附件数

无硬性限制，但建议：
- 单个附件不超过 100MB
- 总大小不超过 500MB（取决于邮件服务商限制）

## 可用文件位置

### 邮件附件位置
接收到的邮件附件自动保存在：
```
C:\Users\axlro\mail-attachments\{profile}\{message-id}\{file}
```

Agent 可以参考邮件中提供的"【重要】附件访问说明"部分，获取完整的绝对路径。

## 生成文件位置
Agent 生成的新文件应该保存到：
```
C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\
```

这是为了方便管理和备份，所有生成的文件都会集中在这个位置。

## 故障排查

### 问题1：Agent 说"见附件"但没有附件
**原因：** Agent 没有按照规定的格式指定附件

**解决步骤：**

1. **检查 Agent 是否看到了指示**
   
   是的，现在系统自动在每条发送给 Agent 的邮件（agentReply 类型）中添加了【回复格式说明】部分，其中明确说明了如何指定附件。

2. **确保网络畅通**
   
   Agent 需要识别出这个格式说明。如果 Agent 忽视了这些指示，可能是：
   - Agent 不是最新版本
   - Agent 的上下文窗口太短，没有看到完整指示
   - Agent 对指示的理解有偏差

3. **重新发送邮件**
   
   向 Agent 重新发送邮件，明确告诉它使用什么格式。例如：
   
   > "请分析数据并整理成摘要文件。完成后，按照以下格式回复：
   > 
   > 我的分析结果：...
   > 
   > ===ATTACHMENTS===
   > C:\\path\\to\\your\\file.txt
   > ===END===
   > 
   > 不要忘记标记！"

4. **使用诊断工具检查文件**
   
   如果 Agent 生成了文件但没有正确指定，可以手动检查文件是否存在：
   
   ```powershell
   cd c:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel
   node utils/diagnose-attachment.js "C:\path\to\file.txt"
   ```
   
   这个工具会检查：
   - 文件是否存在
   - 文件大小
   - 文件权限
   - 文件内容预览

### 问题2：Agent 指定了附件但没有发送
**原因：** 文件不存在或路径错误

**解决步骤：**

1. **查看控制台日志**
   
   检查 Node.js 控制台输出，查找：
   ```
   [Agent] 成功解析 X 个要发送的附件
   ```
   
   如果看到这个消息，说明格式被正确识别了。

2. **检查文件是否真的存在**
   
   ```powershell
   node utils/diagnose-attachment.js "C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\summary.txt"
   ```
   
   根据输出判断文件状态。

3. **确认路径是绝对路径**
   
   - ✅ 推荐：`C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\file.txt`
   - ✅ 也可以：`C:/Users/axlro/.openclaw/workspace/hooks/oc-email-channel/generated-attachments/file.txt`
   - ❌ 错误：`workspace/output/file.txt`（相对路径）
   - ❌ 错误：`./output/file.txt`（相对路径）

4. **检查文件访问权限**
   
   确保当前用户（运行 Node.js 的用户）有读取权限。

### 问题3：Agent 多次生成同名文件导致覆盖
**建议：**

让 Agent 在文件名中添加时间戳：

```
C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\summary_2026-03-23_143022.txt
```

这样可以避免覆盖，同时保留历史记录。

## 问题排查检查清单

当遇到附件问题时，按以下清单排查：

### 对于 Agent 的检查
- [ ] Agent 是否看到了【回复格式说明】部分？（应该在发送给 Agent 的每条邮件末尾）
- [ ] Agent 是否理解了 `===ATTACHMENTS===` 格式？
- [ ] 是否需要在提示词中重复说明或强调格式？
- [ ] 查看 OpenClaw 会话日志，确认 Agent 看到了指示

### 对于文件的检查
- [ ] 文件是否确实存在？
  ```powershell
  node utils/diagnose-attachment.js "C:\path\to\file"
  ```
- [ ] 路径是否为绝对路径（不是相对路径）？
- [ ] 文件路径拼写是否正确（注意大小写）？
- [ ] 当前用户是否对文件有读取权限？
- [ ] 文件是否被其他程序锁定？

### 对于格式的检查
- [ ] 回复中是否包含了 `===ATTACHMENTS===` 标记？
- [ ] 是否包含了对应的 `===END===` 标记？
- [ ] 标记之间的路径是否为绝对路径？
- [ ] 路径行之间没有混入其他文本吗？

### 对于系统日志的检查
- [ ] 控制台是否输出：`[Agent] 成功解析 X 个要发送的附件`？
- [ ] 是否输出了：`[Mailer] 发送邮件，包含 X 个附件`？
- [ ] 是否输出了：`[Webhook Router] agent 回复包含 X 个附件`？
- [ ] 是否有报错信息（ERROR）或警告（WARN）？

### 诊断步骤
1. 重新启动 oc-email-channel 服务
2. 发送测试邮件给 Agent
3. 查看控制台输出
4. 使用诊断工具检查文件
5. 检查 Agent 的会话历史

## 日志输出

当成功检测到附件时，控制台会输出：
```
[Agent] 检测到 2 个要发送的附件
[Mailer] 发送邮件，包含 2 个附件
[Webhook Router] agent 回复包含 2 个附件
```

## 示例工作流

### 场景：用户发送 CSV 文件要求分析

**用户邮件：**
```
主题：分析我的销售数据
附件：sales_data.csv

内容：请分析这份数据，给我一份总结报告（txt格式）
```

**Agent 处理：**
1. 接收邮件和 CSV 文件
2. 读取 CSV：`C:\Users\axlro\mail-attachments\gmail\msg-123\xxxx_sales_data.csv`
3. 执行分析
4. 生成报告文件：`C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\analysis_report.txt`
5. 返回回复：
   ```
   我已经深入分析了您的销售数据，主要发现：
   - 2月销售增长 15%
   - 客户留存率：87%
   - 平均订单价值提升 12%
   
   详细报告请见附件。
   
   ===ATTACHMENTS===
   C:\Users\axlro\.openclaw\workspace\hooks\oc-email-channel\generated-attachments\analysis_report.txt
   ===END===
   ```
6. 系统自动发送带附件的邮件

## 限制说明

- 目前不支持在附件标记内添加注释或其他内容
- 不支持动态生成附件（必须是已存在的文件）
- 如果指定的文件不存在，该文件将被忽略，其他附件仍会正常发送
