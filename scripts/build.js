const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const packageJson = require('../package.json');

const configuredVersion = String(process.env.REACT_APP_VERSION || packageJson.version)
  .trim()
  .replace(/^v/i, '');
if (!/^\d+\.\d+\.\d+$/.test(configuredVersion)) {
  console.error('REACT_APP_VERSION must use the format 1.2.3.');
  process.exit(1);
}

const deploymentId = String(
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  process.env.COMMIT_REF ||
  new Date().toISOString()
).replace(/[^0-9A-Za-z.-]/g, '').slice(0, 20);
const version = `V${configuredVersion}+${deploymentId}`;
const buildScript = require.resolve('react-scripts/scripts/build');
const result = spawnSync(process.execPath, [buildScript], {
  cwd: path.resolve(__dirname, '..'),
  env: {
    ...process.env,
    REACT_APP_DEPLOYED_VERSION: version
  },
  stdio: 'inherit'
});

if (result.error) {
  console.error('Unable to start the frontend build:', result.error);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status || 1);

const buildVersionPath = path.resolve(__dirname, '../build/build-version.json');
fs.writeFileSync(buildVersionPath, `${JSON.stringify({ version }, null, 2)}\n`);
console.log(`Built platform version ${version}`);
