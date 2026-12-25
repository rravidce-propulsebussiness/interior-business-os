import { createRunOncePlugin, withInfoPlist } from 'expo/config-plugins';

export function configureGoogleInfoPlist(plist, values) {
  const iosClientId = values.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim();
  const webClientId = values.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim();
  if (!iosClientId) return plist;
  const pattern = /^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/;
  if (
    !['staging', 'development'].includes(values.EXPO_PUBLIC_APP_ENV) ||
    !pattern.test(iosClientId) ||
    iosClientId.length > 256 ||
    !webClientId ||
    !pattern.test(webClientId) ||
    webClientId.length > 256
  )
    throw new Error(
      'Native Google client IDs require a valid staging or development configuration.',
    );
  const scheme = iosClientId.split('.').reverse().join('.');
  const types = Array.isArray(plist.CFBundleURLTypes)
    ? [...plist.CFBundleURLTypes]
    : [];
  if (
    !types.some(
      (type) =>
        Array.isArray(type.CFBundleURLSchemes) &&
        type.CFBundleURLSchemes.includes(scheme),
    )
  )
    types.push({ CFBundleURLSchemes: [scheme] });
  return {
    ...plist,
    GIDClientID: iosClientId,
    GIDServerClientID: webClientId,
    CFBundleURLTypes: types,
  };
}

const plugin = createRunOncePlugin(
  (config) =>
    withInfoPlist(config, (mod) => {
      mod.modResults = configureGoogleInfoPlist(mod.modResults, process.env);
      return mod;
    }),
  'business-google-credentials',
  '0.0.1',
);

export default plugin;
