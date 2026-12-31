const { getDefaultConfig } = require('expo/metro-config');
const fs = require('fs');
const path = require('path');

const config = getDefaultConfig(__dirname);

const optionAFirebaseExcluded = fs.existsSync(
  path.resolve(__dirname, 'react-native.config.js')
);
const firebaseNativeStubPath = path.resolve(
  __dirname,
  'src/stubs/firebaseNativeStub.js'
);

const originalResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === 'react-native/asset-registry') {
    return {
      filePath: path.resolve(
        __dirname,
        'node_modules/@react-native/assets-registry/registry.js'
      ),
      type: 'sourceFile',
    };
  }
  // Option A Android preview: avoid loading excluded native Firebase TurboModules
  // at JS startup while keeping original Firebase source files intact.
  if (
    optionAFirebaseExcluded &&
    platform === 'android' &&
    moduleName.startsWith('@react-native-firebase/')
  ) {
    return {
      filePath: firebaseNativeStubPath,
      type: 'sourceFile',
    };
  }
  if (originalResolveRequest) {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
