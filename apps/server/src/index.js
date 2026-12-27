import { createTwiggyServer } from "./http/server.js";

const { server, config } = createTwiggyServer();

server.listen(config.port, config.host, () => {
  console.log(`Twiggy Genie server running at http://${config.host}:${config.port}`);
  console.log(`Remote MCP endpoint: http://${config.host}:${config.port}/mcp`);
  console.log(`Eval token endpoint: POST http://${config.host}:${config.port}/api/eval/token`);
  console.log(`Database: ${config.dbPath}`);
  console.log(
    `Genie AI engine: ${config.geminiApiKey ? "gemini" : config.openaiApiKey ? "openai" : "local"}`,
  );
});

process.on("SIGINT", () => {
  server.close(() => process.exit(0));
});
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
