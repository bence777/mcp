import { PortSchema } from "@evolving/sdk";
import { createApp } from "./app.js";
const app = await createApp({ logger: true });
try {
  await app.listen({
    port: PortSchema.parse(process.env.API_PORT ?? 4000),
    host: process.env.API_HOST ?? "127.0.0.1",
  });
} catch (error) {
  app.log.error(error);
  await app.close();
  process.exitCode = 1;
}
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
