function renderTemplate(template, data) {
  return template.replace(/\{\{(.*?)\}\}/g, (_, key) => data[key.trim()] || "");
}

// 导入附件处理模块
import { processAttachments, generateAttachmentSummary } from "./attachment-processor.js";

export function createEventHandler({ typeMap, openclawGateway, hooksToken, runAgentReply, sendMail, defaultRecipient }) {
  return async function handleEvent(event) {
    const conf = typeMap[event.type];
    console.log("[Webhook Router] 配置项:", conf);

    if (!conf) {
      console.log("[Webhook Router] 未识别类型:", event.type);
      return;
    }

    let text = renderTemplate(conf.template, event);
    console.log(`[Webhook Router] 处理事件: ${event.type}`);
    console.log("[Webhook Router] 模板渲染结果:", text);

    // 处理附件信息
    let processedAttachments = [];
    if (event.attachmentPaths && event.attachmentPaths.length > 0) {
      console.log(`[Webhook Router] 处理 ${event.attachmentPaths.length} 个附件...`);
      processedAttachments = await processAttachments(event.attachmentPaths);
      
      // 生成附件摘要，附加到邮件文本
      const attachmentSummary = generateAttachmentSummary(processedAttachments);
      if (attachmentSummary) {
        text += attachmentSummary;
        
        // 添加附件访问说明
        text += "\n\n【重要】附件访问说明:\n";
        text += "以下文件已保存在系统中，可以直接访问：\n";
        for (const att of processedAttachments) {
          if (att.absolutePath) {
            text += `- ${att.filename}: ${att.absolutePath}\n`;
          }
        }
        text += "请使用上述绝对路径直接访问文件，无需创建临时目录。\n";
      }
    }
    
    // 添加关于如何回复和发送附件的说明
    if (conf.action === "agentReply") {
      text += "\n\n" + "=".repeat(60) + "\n";
      text += "【回复格式说明】\n";
      text += "如需在回复中发送文件附件，请在回复末尾按以下格式指定：\n\n";
      text += "===ATTACHMENTS===\n";
      text += "C:\\Users\\axlro\\.openclaw\\workspace\\hooks\\oc-email-channel\\generated-attachments\\file1.txt\n";
      text += "C:\\Users\\axlro\\.openclaw\\workspace\\hooks\\oc-email-channel\\generated-attachments\\file2.pdf\n";
      text += "===END===\n\n";
      text += "推荐将生成的文件保存到 generated-attachments 文件夹。\n";
      text += "例如，生成了文件 summary.txt，您的回复应该是：\n\n";
      text += "文件已整理为摘要，见附件：summary.txt\n\n";
      text += "===ATTACHMENTS===\n";
      text += "C:\\Users\\axlro\\.openclaw\\workspace\\hooks\\oc-email-channel\\generated-attachments\\summary.txt\n";
      text += "===END===\n";
      text += "=".repeat(60) + "\n";
    }

    try {
      switch (conf.action) {
        case "systemEvent":
          await fetch(`${openclawGateway}/hooks/wake`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${hooksToken}`
            },
            body: JSON.stringify({ text, mode: "now" })
          });
          break;

        case "agentReply": {
          const replyTo = event.from || defaultRecipient || "";
          const subject = event.subject ? `Re: ${event.subject}` : "任务结果";
          
          // 将附件信息作为上下文传给 runAgentReply
          const agentResult = await runAgentReply(text, {
            attachments: processedAttachments,
            originalEvent: event
          });
          console.log("[Webhook Router] agent 结果:", agentResult);

          if (agentResult && replyTo) {
            // agentResult 现在是 { text, attachments } 对象
            const replyText = agentResult.text || agentResult;
            const replyAttachments = agentResult.attachments || [];
            
            const mailOptions = {
              to: replyTo,
              subject,
              text: replyText
            };
            
            // 如果有附件，添加到邮件中
            if (replyAttachments && replyAttachments.length > 0) {
              mailOptions.attachments = replyAttachments;
              console.log(`[Webhook Router] agent 回复包含 ${replyAttachments.length} 个附件`);
            }
            
            await sendMail(mailOptions);
            console.log(`[Webhook Router] agent 结果已发送至 ${replyTo}`);
          }
          break;
        }

        case "agentTurn":
          await fetch(`${openclawGateway}/hooks/agent`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${hooksToken}`
            },
            body: JSON.stringify({
              message: text,
              name: conf.target || "webhook",
              wakeMode: "now"
            })
          });
          break;

        case "sendMail": {
          const to = event.to || defaultRecipient || "";
          await sendMail({
            to,
            subject: event.subject || "OpenClaw 通知",
            text: event.body || text
          });
          break;
        }

        case "relay":
          await fetch(conf.relayUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(event)
          });
          break;

        default:
          console.log("[Webhook Router] 未定义 action:", conf.action);
      }
    } catch (err) {
      console.error("[Webhook Router] 处理异常:", err);
    }
  };
}
