import { requireNativeModule } from "expo-modules-core";

type PhotoFeaturesNativeModule = {
  computePerceptualHash(uri: string): Promise<string>;
};

const NativeModule = requireNativeModule<PhotoFeaturesNativeModule>("PhotoFeatures");

export async function computePerceptualHash(uri: string): Promise<string> {
  if (!uri) throw new Error("A local photo URI is required.");
  return NativeModule.computePerceptualHash(uri);
}
