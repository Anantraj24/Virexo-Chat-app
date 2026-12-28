# Hosting release gate

On 28 December 2026 UTC, the public Firebase page returned HTTP 200, but its published JavaScript used `http://localhost:5000` for both REST requests and Socket.IO. The API origin listed in the repository returned HTTP 404 on both `/health` and `/ready`. This is a deployment blocker, not evidence of a successful release. No hosting settings were changed during this check.

## Before publishing

1. Identify the correct, authorized public HTTPS API origin from the hosting dashboard. Confirm the deployed Git commit and apply any approved migrations in staging before considering production.
2. Configure the API to allow credentialed requests from the exact HTTPS web origin. Export the API origin as `VITE_API_URL` for the **Vite build** and set `VIREXO_WEB_ORIGIN` if the browser will use a different origin from the existing Firebase site. Do not put API keys in a Vite variable.
3. Run `npm run build:hosting` from the repository root. It refuses a missing or localhost origin, redirects, a wrong origin policy, or an unhealthy/unready API before building. The [Firebase predeploy hook](https://firebase.google.com/docs/cli/#set_up_predeploy_and_postdeploy_scripted_tasks) runs the same guarded build instead of publishing an old local bundle.
4. Use an approved staging site and disposable accounts to check login, refresh, direct chat and Socket.IO reconnect. Verify a supported private attachment with the approved storage provider and run the [relay checklist](turn-staging.md) before enabling calls. Existing feature flags stay off until the associated checks are verified.
5. Record the candidate commit, CI run, staged URL, and observations. Check the Android APK and push separately. Publish only when authorized; point rollback to a known working Firebase release and the compatible API version.

The local verification command does not contact hosted services or deploy. The hosting build performs read-only public health checks; the deploy command is separate.
