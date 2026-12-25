package com.businessos.googlecredentials

import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * CredentialManager flow preserved from the existing Android app's
 * NativeGoogleSignIn.kt. This module has no cookies, browser fallback, network
 * exchange, disk persistence, token logs, or business authorization logic.
 */
class BusinessGoogleCredentialsModule : Module() {
  private var inFlight = false

  override fun definition() = ModuleDefinition {
    Name("BusinessGoogleCredentials")

    AsyncFunction("signIn") Coroutine { webClientId: String, _: String?, nonceDigest: String ->
      withContext(Dispatchers.Main) {
        if (!validClientId(webClientId) || !nonceDigest.matches(Regex("^[a-f0-9]{64}$")))
          throw failure("ERR_GOOGLE_CONFIGURATION")
        if (inFlight) throw failure("ERR_GOOGLE_UNAVAILABLE")
        val activity = appContext.currentActivity ?: throw failure("ERR_GOOGLE_UNAVAILABLE")
        if (activity.isFinishing || activity.isDestroyed) throw failure("ERR_GOOGLE_UNAVAILABLE")
        inFlight = true
        try {
          val option = GetSignInWithGoogleOption.Builder(webClientId).setNonce(nonceDigest).build()
          val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
          // Keep the foreground Activity while the system picker covers it.
          // Expo cancels the coroutine when its module context is destroyed;
          // pausing the Activity alone must not cancel account selection.
          val manager = CredentialManager.create(activity.applicationContext)
          val credential = manager.getCredential(activity, request).credential
          if (credential !is CustomCredential ||
            credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)
            throw failure("ERR_GOOGLE_CREDENTIAL")
          val token = GoogleIdTokenCredential.createFrom(credential.data).idToken
          if (token.length > 16384 || !token.matches(Regex("^[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$")))
            throw failure("ERR_GOOGLE_CREDENTIAL")
          mapOf("idToken" to token)
        } catch (error: GetCredentialCancellationException) {
          throw failure("ERR_GOOGLE_CANCELLED")
        } catch (error: GetCredentialProviderConfigurationException) {
          throw failure("ERR_GOOGLE_UNAVAILABLE")
        } catch (error: NoCredentialException) {
          throw failure("ERR_GOOGLE_UNAVAILABLE")
        } catch (error: CancellationException) {
          throw error
        } catch (error: CodedException) {
          throw error
        } catch (error: Exception) {
          throw failure("ERR_GOOGLE_CREDENTIAL")
        } finally {
          inFlight = false
        }
      }
    }

    AsyncFunction("clear") Coroutine { ->
      val context = appContext.reactContext ?: throw failure("ERR_GOOGLE_UNAVAILABLE")
      try {
        CredentialManager.create(context).clearCredentialState(ClearCredentialStateRequest())
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        throw failure("ERR_GOOGLE_UNAVAILABLE")
      }
    }
  }

  private fun validClientId(value: String) = value.length <= 256 &&
    value.matches(Regex("^[0-9]+-[A-Za-z0-9_-]+\\.apps\\.googleusercontent\\.com$"))

  private fun failure(code: String) = CodedException(code, "Google sign-in could not be completed.", null)
}
