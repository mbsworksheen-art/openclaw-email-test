/// <reference types="node" />
import { fileURLToPath, pathToFileURL } from "url";
import path from "path";

const handler = async (event: { type: string; action: string }) => {
  if (event.type !== "gateway" || event.action !== "startup") return;

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  // router.js 与 handler.ts 同目录
  const routerPath = path.resolve(__dirname, "router.js");

  const { default: app, startImapReceiver } = await import(pathToFileURL(routerPath).href);

  const PORT = Number(process.env.WEBHOOK_PORT) || 8080;
  app.listen(PORT, () => {
    console.log(`[Webhook Router Hook] Express server running on port ${PORT}`);
    startImapReceiver();
  });
};

export default handler;
