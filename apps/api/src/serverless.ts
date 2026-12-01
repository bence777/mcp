import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "./app.js";

let ready: ReturnType<typeof createApp> | undefined;
export async function serverlessHandler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  // Reuse only infrastructure. Auth and MCP transport remain request-local.
  ready ??= createApp({ logger: true, disconnect: false })
    .then(async (app) => {
      await app.ready();
      return app;
    })
    .catch((error) => {
      ready = undefined;
      throw error;
    });
  const app = await ready;
  await new Promise<void>((resolve, reject) => {
    const done = () => {
      res.off("error", fail);
      resolve();
    };
    const fail = (error: Error) => {
      res.off("finish", done);
      res.off("close", done);
      reject(error);
    };
    res.once("finish", done);
    res.once("close", done);
    res.once("error", fail);
    app.server.emit("request", req, res);
  });
}
