import ExpoModulesCore
import GoogleSignIn
import UIKit

public class BusinessGoogleCredentialsAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  public func application(_ app: UIApplication, open url: URL,
    options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    // Google validates the registered callback and pending native auth state.
    // Do not copy callbacks or tokens into Expo Router or a WebView cookie jar.
    return GIDSignIn.sharedInstance.handle(url)
  }
}
