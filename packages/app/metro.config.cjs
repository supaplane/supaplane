const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.watchFolders.push(path.resolve(__dirname, "../../brand/providers"));
const javascriptExtension = ".js";

// Keep explicit ESM specifiers while Metro bundles the TypeScript sources.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  try {
    return context.resolveRequest(context, moduleName, platform);
  } catch (error) {
    if (!moduleName.startsWith(".") || !moduleName.endsWith(javascriptExtension)) throw error;
    return context.resolveRequest(
      context,
      moduleName.slice(0, -javascriptExtension.length),
      platform,
    );
  }
};

module.exports = config;
