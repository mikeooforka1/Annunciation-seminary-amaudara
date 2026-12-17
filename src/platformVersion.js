const configuredVersion = process.env.REACT_APP_VERSION || '0.1.0';
const buildVersion = process.env.REACT_APP_DEPLOYED_VERSION;

const CURRENT_PLATFORM_VERSION = buildVersion || (/^V/i.test(configuredVersion)
  ? configuredVersion.toUpperCase()
  : `V${configuredVersion}`);

export default CURRENT_PLATFORM_VERSION;

export const fetchDeployedPlatformVersion = async () => {
  const publicUrl = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
  const buildVersionUrl = new URL(`${publicUrl}/build-version.json`, window.location.origin);
  buildVersionUrl.searchParams.set('check', String(Date.now()));
  const response = await fetch(buildVersionUrl.toString(), {
    cache: 'no-store'
  });
  if (!response.ok) throw new Error(`Build version request failed (${response.status}).`);
  const payload = await response.json();
  if (typeof payload?.version !== 'string' || !payload.version.trim()) {
    throw new Error('The deployment did not return a valid build version.');
  }
  return payload.version.trim();
};
