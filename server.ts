import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import admin from "firebase-admin";

  // Initialize Firebase Admin
  try {
    const projectId = process.env.FIREBASE_PROJECT_ID || "gen-lang-client-0300032932";
    // For Custom Tokens, we ideally need a service account. 
    // In this environment, we try to use default credentials or minimal init.
    admin.initializeApp({
      projectId: projectId
    });
    console.log(`[Firebase Admin] Initialized for project: ${projectId}`);
    
    // Test signing capability
    admin.auth().createCustomToken("test-uid").then(() => {
      console.log("[Firebase Admin] Signer initialized successfully (Custom Tokens supported)");
    }).catch(e => {
      console.warn("[Firebase Admin] Signer test failed. Custom Tokens may not work without a Service Account key.", e.message);
    });
  } catch (e) {
    console.error("[Firebase Admin] Initialization failed:", e);
  }

const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1499977583050358985";
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || "bYNeqBTUBIDRG4HsYuscbSiZJ3iOVeuw";
const NS_AUTH_API_KEY = process.env.NS_AUTH_API_KEY || "nsauth_QMVI96jizkxs-lFOjDFzv7K8CQVfbDtoI8EKIECFVJU";

async function startServer() {
  const app = express();
  const PORT = 3000;
  
  app.use(express.json());

  const getOrigin = (req: any) => {
    let protocol = (req.headers['x-forwarded-proto'] as string);
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    
    // In AI Studio, we want to force https for external URLs
    if (!protocol) {
      if (host?.includes('.run.app') || host?.includes('ais-')) {
        protocol = 'https';
      } else {
        protocol = 'http';
      }
    }
    
    return `${protocol}://${host}`.replace(/\/$/, "");
  };

  // OAuth endpoint that gives the authorize URL
  app.get('/api/auth/url', (req, res) => {
    const origin = getOrigin(req);
    const redirect_uri = `${origin}/auth/callback`;
    
    console.log(`[Auth] GET /api/auth/url from host: ${req.headers.host}`);
    console.log(`[Auth] Protocol: ${req.headers['x-forwarded-proto']}, External Host: ${req.headers['x-forwarded-host']}`);
    console.log(`[Auth] Generated Redirect URI: ${redirect_uri}`);
    
    res.json({ 
      client_id: DISCORD_CLIENT_ID,
      redirect_uri: redirect_uri
    });
  });

  // Track codes to prevent double-exchange within a short window
  const codeCache = new Set<string>();

  // Callback handler for Discord OAuth
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const { code, error, error_description } = req.query;
    
    console.log(`[Auth Callback] Hit: ${req.url}`);
    const origin = getOrigin(req);
    const redirectUri = `${origin}/auth/callback`;

    if (error) {
       console.error(`[Auth Callback] Discord error: ${error} - ${error_description}`);
       const fullError = `${error}: ${error_description}`;
       return res.send(`<html><body><script>if(window.opener){window.opener.postMessage({type:'OAUTH_ERROR',error:${JSON.stringify(fullError)}},'*');window.close();}else{window.location.href='/?error='+encodeURIComponent(${JSON.stringify(fullError)});}</script></body></html>`);
    }
    
    if (!code || codeCache.has(String(code))) {
       if (code && codeCache.has(String(code))) {
         console.warn("[Auth Callback] Duplicate code hit, ignoring");
         return res.status(204).end();
       }
       return res.send(`<html><body><script>if(window.opener){window.opener.postMessage({type:'OAUTH_ERROR',error:'No code provided'},'*');window.close();}else{window.location.href='/?error=no_code';}</script></body></html>`);
    }

    const codeStr = String(code);
    codeCache.add(codeStr);
    setTimeout(() => codeCache.delete(codeStr), 30000); // 30s TTL

    try {
      console.log(`[Token Exchange] Exchanging code: ${String(code).substring(0, 5)}...`);
      console.log(`[Token Exchange] Using redirect_uri: ${redirectUri}`);

      // 1. Exchange code
      const tokenParams = new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: redirectUri
      });

      const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: tokenParams
      });
      
      const tokenData = await tokenRes.json() as any;
      
      if (!tokenRes.ok) {
        console.error(`[Token Exchange] FAILED: ${tokenRes.status} ${tokenRes.statusText}`, tokenData);
        const errorMsg = `Token exchange failed: ${JSON.stringify(tokenData)}`;
        return res.send(`
          <html>
            <body>
              <script>
                if (window.opener) {
                  window.opener.postMessage({ type: 'OAUTH_ERROR', error: ${JSON.stringify(errorMsg)} }, '*');
                  window.close();
                } else {
                  window.location.href = '/?error=' + encodeURIComponent(${JSON.stringify(errorMsg)});
                }
              </script>
            </body>
          </html>
        `);
      }

      // 2. Get user info
      const userRes = await fetch('https://discord.com/api/v10/users/@me', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const userData = await userRes.json() as any;

      // 3. Check membership - Use /users/@me/guilds as it's more reliable without a bot
      const NETWORK_SCHOOL_GUILD_ID = '900827411917201418';
      const guildsRes = await fetch('https://discord.com/api/v10/users/@me/guilds', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      
      const guilds = await guildsRes.json();
      let isMember = false;
      let userInGuild: any = null;

      if (Array.isArray(guilds)) {
        userInGuild = guilds.find((g: any) => g.id === NETWORK_SCHOOL_GUILD_ID);
        isMember = !!userInGuild;
      } else {
        console.error("Failed to fetch user guilds:", guilds);
        // Fallback to the member endpoint if guilds failed
        const guildMemberRes = await fetch(`https://discord.com/api/v10/users/@me/guilds/${NETWORK_SCHOOL_GUILD_ID}/member`, {
          headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        isMember = guildMemberRes.ok;
      }
      
      if (!isMember) {
        if (Array.isArray(guilds)) {
          console.log(`[Auth Callback] User is in ${guilds.length} guilds. First 5 IDs:`, guilds.slice(0, 5).map((g: any) => g.id).join(', '));
        }
        const errorMsg = "You are not a verified member of the Network School Discord.";
        return res.send(`
          <html>
            <body>
              <script>
                if (window.opener) {
                  window.opener.postMessage({ type: 'OAUTH_ERROR', error: ${JSON.stringify(errorMsg)} }, '*');
                  window.close();
                } else {
                  window.location.href = '/?error=' + encodeURIComponent(${JSON.stringify(errorMsg)});
                }
              </script>
            </body>
          </html>
        `);
      }

      // 4. Generate Firebase Custom Token
      let firebaseToken = undefined;
      const isAdminEmail = userData.email === 'jalendnelson@gmail.com';
      try {
        console.log(`[Firebase Admin] Generating token for uid: discord:${userData.id}...`);
        console.log(`[Firebase Admin] Claims: email=${userData.email}, isAdmin=${isAdminEmail}`);
        firebaseToken = await admin.auth().createCustomToken(`discord:${userData.id}`, {
          email: userData.email,
          email_verified: true, // Discord emails are verified for our purposes here
          isAdmin: isAdminEmail,
          discordId: userData.id
        });
      } catch (e) {
        console.error("[Firebase Admin] Token creation failed. Ensure Firebase Admin is properly initialized.", e);
      }

      const userPayload = {
        member: true,
        discordId: userData.id,
        name: userData.global_name || userData.username,
        email: userData.email,
        discordAvatar: userData.avatar,
        roles: ["Verified Member"],
        roleIds: userInGuild?.roles || [],
        firebaseToken: firebaseToken // Pass custom token to frontend
      };

      // 5. Send success
      res.send(`
        <html>
          <body style="background: #f9fafb; display: flex; align-items: center; justify-content: center; height: 100vh; font-family: sans-serif;">
            <div style="text-align: center; color: #374151;">
              <div style="width: 32px; height: 32px; border: 3px solid #e5e7eb; border-top-color: #000; border-radius: 50%; animate: spin 1s linear infinite; margin: 0 auto 12px;"></div>
              <p style="font-weight: 500;">Authenticated!</p>
              <script>
                const user = ${JSON.stringify(userPayload)};
                const userJson = JSON.stringify(user);
                
                if (window.opener && window.opener !== window) {
                  window.opener.postMessage({ type: 'OAUTH_SUCCESS', user: user }, '*');
                  window.close();
                } else {
                  try {
                    localStorage.setItem('ns_user', userJson);
                    sessionStorage.setItem('ns_user', userJson);
                  } catch (e) {}
                  window.location.href = '/?auth=success#auth_user=' + btoa(unescape(encodeURIComponent(userJson)));
                }
              </script>
            </div>
            <style>@keyframes spin { to { transform: rotate(360deg); } }</style>
          </body>
        </html>
      `);
    } catch (e: any) {
      console.error("Callback error", e);
      const errorMsg = e.message || "Internal Server Error during callback";
      res.send(`
        <html>
          <body>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'OAUTH_ERROR', error: ${JSON.stringify(errorMsg)} }, '*');
                window.close();
              } else {
                window.location.href = '/?error=' + encodeURIComponent(${JSON.stringify(errorMsg)});
              }
            </script>
          </body>
        </html>
      `);
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
