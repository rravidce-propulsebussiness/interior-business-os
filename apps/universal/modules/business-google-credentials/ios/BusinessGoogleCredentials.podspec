Pod::Spec.new do |s|
  s.name = 'BusinessGoogleCredentials'
  s.version = '0.0.1'
  s.summary = 'Business OS native Google credentials adapter'
  s.description = 'Nonce-bound Google ID tokens for the Business OS universal app.'
  s.license = { :type => 'Private' }
  s.author = 'Business OS'
  s.homepage = 'https://github.com/rravidce-propulsebussiness/interior-business-os'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { :git => 'https://github.com/rravidce-propulsebussiness/interior-business-os.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # 10.1.0 preserves custom nonces through Device Policy continuation. This is
  # Google's final CocoaPods release; later upgrades require an SPM migration.
  s.dependency 'GoogleSignIn', '10.1.0'
  s.source_files = '**/*.{h,m,swift}'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'SWIFT_COMPILATION_MODE' => 'wholemodule' }
end
