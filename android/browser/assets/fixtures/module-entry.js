import { moduleDependencyUrls, moduleName, moduleValue } from "./module-api.js";
globalThis.auroraModuleOrder.push("entry");
document.getElementById("module-result").textContent =
  auroraModuleOrder.join(">") + " AURORA_MODULE_GRAPH_OK " + moduleName + " " + moduleValue +
  " " + moduleDependencyUrls + "|" + import.meta.url;
import("./module-lazy.js").then(
  ({ lazyValue, lazyUrl }) => {
    document.getElementById("dynamic-import-result").textContent =
      lazyValue === 84 && lazyUrl === "http://127.0.0.1:4174/module-lazy.js"
        ? "AURORA_DYNAMIC_IMPORT_OK " + lazyValue + " " + lazyUrl
        : "AURORA_DYNAMIC_IMPORT_INVALID";
  },
  (error) => {
    console.error("dynamic import failed", error.name, error.message);
    document.getElementById("dynamic-import-result").textContent = "AURORA_DYNAMIC_IMPORT_REJECTED " + error.name;
  },
);
