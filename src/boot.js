// Mounts the sponsor runtime in #agent-app. If it fails, the page still works and says so.
import { boot } from "./runtime/index.js";
try {
  await boot("#agent-app", { originUrl: new URL("./", location.href).href, sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", location.href).href });
  dispatchEvent(new Event("waybill:booted"));
} catch (e) {
  console.error(e);
  document.querySelector("#assistant-status").textContent = "The assistant couldn't start in this browser. The rest of the page still works.";
}
