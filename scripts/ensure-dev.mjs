import { spawn } from "node:child_process";
import net from "node:net";

const DEV_URLS = ["http://localhost:1420/", "http://127.0.0.1:1420/", "http://[::1]:1420/"];

function portOpen(port, host) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host }, () => {
      socket.end();
      resolve(true);
    });
    socket.on("error", () => resolve(false));
  });
}

async function viteReady() {
  for (const url of DEV_URLS) {
    try {
      const response = await fetch(url, { method: "GET" });
      if (response.ok) {
        return true;
      }
    } catch {
      // Try the next local address. Vite may bind IPv6 only.
    }
  }
  return false;
}

const listening =
  (await portOpen(1420, "127.0.0.1")) ||
  (await portOpen(1420, "::1")) ||
  (await portOpen(1420, "localhost"));

if (listening && (await viteReady())) {
  console.log("Reusing existing Vite server at http://localhost:1420/");
  setInterval(() => {}, 1 << 30);
} else {
  const command = process.platform === "win32" ? "cmd.exe" : "pnpm";
  const args = process.platform === "win32" ? ["/c", "pnpm", "dev"] : ["dev"];
  const child = spawn(command, args, { stdio: "inherit" });
  child.on("exit", (code) => {
    process.exit(code ?? 1);
  });
}
