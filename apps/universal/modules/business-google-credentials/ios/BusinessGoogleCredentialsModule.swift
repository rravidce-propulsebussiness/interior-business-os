import ExpoModulesCore
import GoogleSignIn
import UIKit

public class BusinessGoogleCredentialsModule: Module {
  private var pending: Promise?

  public func definition() -> ModuleDefinition {
    Name("BusinessGoogleCredentials")

    AsyncFunction("signIn") { (webClientId: String, iosClientId: String?, nonceDigest: String, promise: Promise) in
      guard self.pending == nil else {
        promise.reject("ERR_GOOGLE_UNAVAILABLE", "Google sign-in is already open.")
        return
      }
      guard self.validClientId(webClientId), let iosClientId, self.validClientId(iosClientId),
        nonceDigest.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
        self.callbackSchemeInstalled(clientId: iosClientId) else {
        promise.reject("ERR_GOOGLE_CONFIGURATION", "Google sign-in is not configured in this build.")
        return
      }
      guard let presenter = self.appContext?.utilities?.currentViewController(),
        presenter.viewIfLoaded?.window != nil else {
        promise.reject("ERR_GOOGLE_UNAVAILABLE", "Google sign-in needs an active application.")
        return
      }
      self.pending = promise
      GIDSignIn.sharedInstance.configuration = GIDConfiguration(clientID: iosClientId, serverClientID: webClientId)
      // Custom nonce support was added in GoogleSignIn 9.0. This module pins
      // 10.1.0 and never calls the older overload that silently omits the nonce.
      GIDSignIn.sharedInstance.signIn(withPresenting: presenter, hint: nil, additionalScopes: nil, nonce: nonceDigest) { [weak self] result, error in
        guard let self, let pending = self.pending else { return }
        self.pending = nil
        let token = result?.user.idToken?.tokenString
        // The application keeps only its Supabase session. It does not retain
        // Google's provider access/refresh credentials after the ID-token handoff.
        GIDSignIn.sharedInstance.signOut()
        if let error = error as NSError? {
          // Google's NS_ERROR_ENUM is imported as GIDSignInError.Code in Swift.
          let cancelled = error.domain == kGIDSignInErrorDomain &&
            error.code == GIDSignInError.Code.canceled.rawValue
          let code = cancelled ? "ERR_GOOGLE_CANCELLED" : "ERR_GOOGLE_CREDENTIAL"
          pending.reject(code, "Google sign-in could not be completed.")
          return
        }
        guard let token, token.count <= 16384,
          token.range(of: "^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$", options: .regularExpression) != nil else {
          pending.reject("ERR_GOOGLE_CREDENTIAL", "Google returned an unsupported credential.")
          return
        }
        pending.resolve(["idToken": token])
      }
    }.runOnQueue(.main)

    AsyncFunction("clear") {
      GIDSignIn.sharedInstance.signOut()
    }.runOnQueue(.main)

    OnDestroy { [weak self] in
      DispatchQueue.main.async {
        self?.pending?.reject("ERR_GOOGLE_CANCELLED", "The sign-in session ended.")
        self?.pending = nil
      }
    }
  }

  private func validClientId(_ value: String) -> Bool {
    value.count <= 256 && value.range(of: "^[0-9]+-[A-Za-z0-9_-]+\\.apps\\.googleusercontent\\.com$", options: .regularExpression) != nil
  }

  private func callbackSchemeInstalled(clientId: String) -> Bool {
    let scheme = clientId.components(separatedBy: ".").reversed().joined(separator: ".")
    let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] ?? []
    return types.contains { ($0["CFBundleURLSchemes"] as? [String] ?? []).contains(scheme) }
  }
}
