// Re-export the native module. On web, it will be resolved to StereoDirectionModule.web.ts
// and on native platforms to StereoDirectionModule.ts
export { default } from './src/StereoDirectionModule';
export * from './src/StereoDirection.types';
