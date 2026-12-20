"use strict";
// Windows convenience launcher. Open the local site only after it starts.
const { execFile } = require("node:child_process");
const server = require("./server");
server.on("error", (error) => {
  if (error.code !== "EADDRINUSE") throw error;
  console.error("Port 8100 is in use. If MutiaraChat is already running, open http://127.0.0.1:8100/.");
  process.exitCode = 1;
});
server.on("listening", () => {
  if (process.platform === "win32" && process.env.NO_BROWSER !== "1") {
    execFile("explorer.exe", ["http://127.0.0.1:8100/"], { windowsHide: true }, () => {});
  }
});
