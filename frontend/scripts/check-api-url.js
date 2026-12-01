// Runs before every `npm run build` (the "prebuild" script).
// On Netlify or Render, stop a build that would send visitors' browsers to
// http://localhost:4000, which is what happens when REACT_APP_API_URL is unset.
const hosted = process.env.NETLIFY === 'true' || process.env.RENDER === 'true';
const url = process.env.REACT_APP_API_URL || '';
if (hosted && !/^https:\/\/(?!localhost|127\.0\.0\.1)/.test(url)) {
  console.error(`REACT_APP_API_URL must be the public https:// address of the deployed backend (got "${url || 'unset'}").`);
  console.error('Set it in the hosting provider\'s environment settings, then redeploy. See README "Deployment structure".');
  process.exit(1);
}
