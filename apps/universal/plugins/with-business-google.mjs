import {
  createRunOncePlugin,
  withInfoPlist,
  withPodfile,
} from 'expo/config-plugins';

/** GoogleSignIn's Swift AppCheck dependency imports these Objective-C pods.
 * Limit module maps to the two required dependencies; preserve RN linkage.
 * CocoaPods documents this per-pod option at guides.cocoapods.org/syntax/podfile. */
export function configureGooglePodfile(contents) {
  const anchors = [...contents.matchAll(/^([ \t]*)use_expo_modules![ \t]*$/gm)];
  if (anchors.length !== 1)
    throw new Error(
      'Expected exactly one Expo application target in the generated Podfile.',
    );
  const indent = anchors[0][1];
  const additions = [];
  for (const pod of ['GoogleUtilities', 'RecaptchaInterop']) {
    const declarations = [
      ...contents.matchAll(
        new RegExp(`^[ \\t]*pod[ \\t]+['"]${pod}['"][^\\n]*$`, 'gm'),
      ),
    ];
    if (
      declarations.length > 1 ||
      (declarations.length === 1 &&
        !/:modular_headers[ \t]*=>[ \t]*true\b/.test(declarations[0][0]))
    )
      throw new Error(
        `The ${pod} declaration must uniquely enable modular headers.`,
      );
    if (declarations.length === 0)
      additions.push(`${indent}pod '${pod}', :modular_headers => true`);
  }
  if (additions.length === 0) return contents;
  return contents.replace(
    anchors[0][0],
    `${additions.join('\n')}\n${anchors[0][0]}`,
  );
}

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
  (config) => {
    config = withInfoPlist(config, (mod) => {
      mod.modResults = configureGoogleInfoPlist(mod.modResults, process.env);
      return mod;
    });
    return withPodfile(config, (mod) => {
      if (mod.modResults.language !== 'rb')
        throw new Error(
          'Native Google credentials require the generated Ruby Podfile.',
        );
      mod.modResults.contents = configureGooglePodfile(mod.modResults.contents);
      return mod;
    });
  },
  'business-google-credentials',
  '0.0.1',
);

export default plugin;
