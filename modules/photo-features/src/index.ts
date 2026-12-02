import { requireNativeModule } from "expo-modules-core";

type PhotoFeaturesNativeModule = {
  computePerceptualHash(uri: string): Promise<string>;
};

let nativeModule: PhotoFeaturesNativeModule | null = null;
try {
  nativeModule = requireNativeModule<PhotoFeaturesNativeModule>("PhotoFeatures");
} catch {
  // Expo Go and older installed builds do not include this app-specific native module.
}

export function isPerceptualHashAvailable() {
  return nativeModule !== null;
}

export async function computePerceptualHash(uri: string): Promise<string> {
  if (!uri) throw new Error("A local photo URI is required.");
  if (!nativeModule) {
    throw new Error("当前安装包尚未包含本地视觉分析模块，请使用包含 PhotoMind 原生模块的新版安装包。");
  }
  return nativeModule.computePerceptualHash(uri);
}
