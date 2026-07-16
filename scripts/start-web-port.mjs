const port = process.argv[2] ?? process.env.PORT ?? "4177";
process.env.PORT = port;
await import("../apps/web/server.mjs");
