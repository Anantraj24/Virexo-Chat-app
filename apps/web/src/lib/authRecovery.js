export function shouldWaitForAuthRecovery(error, online) {
  if (error?.status === 401 || error?.status === 403) return false;
  return online === false || error?.code === 'NETWORK_ERROR' || error?.status >= 500;
}
