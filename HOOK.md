---
name: oc-email-channel
description: "Gateway 启动时自动运行 Webhook 路由服务，监听外部事件并分发给 OpenClaw 内部系统。"
metadata: { "openclaw": { "emoji": "🔗", "events": ["gateway:startup"], "requires": { "bins": ["node"] } } }
---

# oc-email-channel Hook

在 Gateway 启动后自动启动：
- Webhook Express 服务器（默认 `WEBHOOK_PORT=8080`）
- 本地 IMAP 收件监听（`IMAP_HOST/IMAP_USER/IMAP_PASS` 或多邮箱模式）

支持两种配置模式：
1. **单邮箱模式**（默认）：通过环境变量 `IMAP_HOST`、`SMTP_HOST` 等配置
2. **多邮箱模式**：通过 `mail-profiles.json`（模板）和 `mail-secrets.json`（凭证）配置，支持热切换

## 关联 Skill

指令文档见 `skills/oc-email-channel/SKILL.md`，路由逻辑见 `hooks/oc-email-channel/router.js`。

## 测试

```powershell
Invoke-RestMethod -Method POST -Uri "http://localhost:8080/api/webhook/test" -ContentType "application/json" -Body '{"type": "alert", "message": "测试"}'
```

## IMAP 环境变量

- `IMAP_HOST`：IMAP 服务器地址（例如 `imap.gmail.com`）
- `IMAP_PORT`：默认 `993`
- `IMAP_USER`：邮箱账号
- `IMAP_PASS`：邮箱密码/授权码
- `IMAP_TLS`：默认 `true`
- `IMAP_BOX`：默认 `INBOX`
- `IMAP_ALLOWED_SENDERS`：白名单发件人（逗号分隔），仅这些地址会触发自动回复
- `IMAP_SKIP_OLD`：默认 `true`，首次启动时建立 UID 基线并跳过历史邮件
- `IMAP_MAX_AGE_MINUTES`：默认 `60`，超过该时长的邮件将被视为旧邮件并跳过
- `IMAP_LOOP_HEADER_NAME`：自动回复防循环标记头名，默认 `x-oc-email-channel-auto-reply`
- `IMAP_LOOP_HEADER_VALUE`：自动回复防循环标记值，默认 `1`
- `IMAP_IGNORE_AUTO_SUBMITTED`：默认 `true`，跳过带 `Auto-Submitted` 的自动邮件

## SMTP 环境变量

- `SMTP_HOST`：SMTP 服务器地址（例如 `smtp.gmail.com`）
- `SMTP_PORT`：默认 `465`
- `SMTP_USER`：发件邮箱账号
- `SMTP_PASS`：发件邮箱密码/授权码
- `SMTP_FROM`：发件地址（默认同 `SMTP_USER`）
- `SMTP_TO`：默认收件人

## 多邮箱支持（Multi-Profile Mode）

### 快速开始

1. **复制模板文件**：
   ```powershell
   Copy-Item mail-secrets.json.example mail-secrets.json
   ```

2. **编辑 mail-secrets.json**，填入你的邮箱和密码：
   ```json
   {
     "activeProfileId": "gmail",
     "secrets": {
       "gmail": {
         "receive": {
            "user": "your-email@gmail.com",
            "pass": "xxx"
          },
          "send": {
            "user": "your-email@gmail.com",
            "pass": "xxx"
          }
       }
     }
   }
   ```

3. **启动应用**，自动进入多邮箱模式

### 配置文件结构

**mail-profiles.json**（提供商模板，提交git）：
- 只包含 SMTP/IMAP 服务器地址等固定信息
- 由开发者维护，包含 Gmail、QQ、163、Outlook 等主流提供商

**mail-secrets.json**（用户凭证，添加到 .gitignore）：
- 包含用户的邮箱地址和密码/授权码
- 不提交版本控制，每个用户自己创建
- 模板文件：`mail-secrets.json.example`

### 环境变量

- `MAIL_PROFILES_FILE`：指向 mail-profiles.json 路径（默认：同目录）
- `MAIL_SECRETS_FILE`：指向 mail-secrets.json 路径（默认：同目录）

如果这两个文件不存在或设置了 `MAIL_PROFILES_FILE` 但 `mail-secrets.json` 不存在，自动回退到单邮箱模式。

### 多邮箱 API 端点

- **GET /api/admin/mail/profiles** - 列出所有配置文件和当前活跃配置
  ```powershell
  Invoke-RestMethod -Uri "http://localhost:8080/api/admin/mail/profiles"
  ```

- **POST /api/admin/mail/switch** - 切换到另一个邮箱账号
  ```powershell
  Invoke-RestMethod -Method POST `
    -Uri "http://localhost:8080/api/admin/mail/switch" `
    -ContentType "application/json" `
    -Body '{"profileId":"qq"}'
  ```

- **POST /api/admin/mail/test** - 测试指定账号的 SMTP/IMAP 连接
  ```powershell
  Invoke-RestMethod -Method POST `
    -Uri "http://localhost:8080/api/admin/mail/test" `
    -ContentType "application/json" `
    -Body '{"profileId":"qq"}'
  ```

- **POST /api/admin/mail/reload** - 重新加载配置文件（热加载）
  ```powershell
  Invoke-RestMethod -Method POST `
    -Uri "http://localhost:8080/api/admin/mail/reload"
  ```

### 防循环机制（Multi-Profile）

- 每个配置文件有独立的 `imap-state-{profileId}.json` 追踪已处理邮件
- 发出的邮件添加 `X-oc-email-channel-Profile` 头标记来源配置
- 接收时检查该头，跳过来自其他配置的邮件，防止跨配置循环
