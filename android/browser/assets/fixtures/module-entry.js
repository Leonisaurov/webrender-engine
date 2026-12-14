import { moduleDependencyUrls, moduleName, moduleValue } from "./module-api.js";
globalThis.auroraModuleOrder.push("entry");
document.getElementById("module-result").textContent =
  auroraModuleOrder.join(">") + " AURORA_MODULE_GRAPH_OK " + moduleName + " " + moduleValue +
  " " + moduleDependencyUrls + "|" + import.meta.url;
import("./module-helper.js").then(
  () => { document.getElementById("dynamic-import-result").textContent = "AURORA_DYNAMIC_IMPORT_UNEXPECTED"; },
  () => { document.getElementById("dynamic-import-result").textContent = "AURORA_DYNAMIC_IMPORT_BLOCKED"; },
);
