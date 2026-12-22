const path = require("node:path");
const { embedClaimsInPe, provenanceClaimsFromEnv } = require("./provenance.cjs");

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "win32") {
    return;
  }
  // Only the setup and portable archives have standalone .cosign.bundle release assets.
  const claims = provenanceClaimsFromEnv({ PROVENANCE_REPO: process.env.PROVENANCE_REPO });
  if (!claims) {
    return;
  }
  const exePath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  embedClaimsInPe(exePath, claims);
};
