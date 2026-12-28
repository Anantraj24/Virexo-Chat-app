import console from 'node:console';
import process from 'node:process';
import { verifyHostingTarget } from './hosting-preflight.mjs';

try {
  const { apiOrigin, webOrigin } = await verifyHostingTarget({
    apiUrl: process.env.VITE_API_URL,
    webUrl: process.env.VIREXO_WEB_ORIGIN || 'https://virexo-chat-app.web.app',
  });
  console.log(`Virexo API is healthy and ready for ${webOrigin} at ${apiOrigin}.`);
} catch (failure) {
  console.error(failure.message);
  process.exitCode = 1;
}
