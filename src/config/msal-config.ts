import { Configuration, PublicClientApplication, BrowserCacheLocation } from "@azure/msal-browser";
import { sendTokenToElectron } from "../utils/sendTokenToElectron";

// MSAL configuration
const msalConfig: Configuration = {
  auth: {
    clientId: "9297e893-98da-423c-8c1f-24c626c6c47a",
    authority: "https://login.microsoftonline.com/f5791d91-daca-4d28-8700-680f7a2f8b6a",
    redirectUri: window.location.origin + import.meta.env.BASE_URL,
    postLogoutRedirectUri: window.location.origin + import.meta.env.BASE_URL,
    navigateToLoginRequestUrl: true
  },
  cache: {
    cacheLocation: BrowserCacheLocation.LocalStorage,
    storeAuthStateInCookie: true

  }
}

// Login request configuration
export const loginRequest = {
  scopes: ["User.Read", "openid", "profile", "email"]
};

// Initialize MSAL instance
export const msalInstance = new PublicClientApplication(msalConfig);

// Handle initialization - resolves immediately after MSAL instance is ready
export const msalInitialized = msalInstance.initialize();

// Process redirect and token acquisition in the background without blocking render
msalInitialized.then(() => {
  msalInstance.handleRedirectPromise().then(async (response) => {
    let account;
    if (response) {
      const accounts = msalInstance.getAllAccounts();
      if (accounts.length > 0) {
        msalInstance.setActiveAccount(accounts[0]);
        account = accounts[0];
      }
    } else {
      // If already logged in, get the active account
      const accounts = msalInstance.getAllAccounts();
      if (accounts.length > 0) {
        msalInstance.setActiveAccount(accounts[0]);
        account = accounts[0];
      }
    }
    if (account) {
      try {
        const tokenResponse = await msalInstance.acquireTokenSilent({
          account,
          scopes: loginRequest.scopes,
        });
        if (tokenResponse && tokenResponse.accessToken) {
          console.log('Access Token acquired');
          sendTokenToElectron(tokenResponse.accessToken).catch(() => {});
        }
      } catch (err) {
        console.warn('Could not send token to Electron:', err);
      }
    }
  }).catch(error => {
    console.error("Redirect error:", error);
  });
}).catch(err => {
  console.warn("MSAL initialization error:", err);
});

// Single login function implementation
export const handleMsalLogin = async () => {
  try {
    await msalInstance.loginRedirect({
      ...loginRequest,
      prompt: 'select_account'
    });
    // After redirect, token will be available in handleRedirectPromise
  } catch (error) {
    console.error("Login failed:", error);
    throw error;
  }
};

// After redirect, send token to Electron if available (only after initialize)
// This logic is now inside the msalInstance.initialize().then(...) block above.

