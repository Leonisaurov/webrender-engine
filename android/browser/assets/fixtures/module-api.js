export { moduleName, moduleValue } from "./module-helper.js";
import { moduleHelperUrl } from "./module-helper.js";
export const moduleApiUrl = import.meta.url;
export const moduleDependencyUrls = `${moduleHelperUrl}|${moduleApiUrl}`;
