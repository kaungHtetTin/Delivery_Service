import { start } from "./src/server.js";

console.log("[app] Top 1 Delivery socket app loaded", {
  nodeEnv: process.env.NODE_ENV || "development",
  port: process.env.PORT || "3000",
});

start();
