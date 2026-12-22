const fs = require("node:fs");
const path = require("node:path");
const { NtExecutable, NtExecutableResource, Resource } = require("resedit");

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_REPO_BYTES = 256;
const MAX_BUNDLE_BYTES = 512;

function parseProvenanceRepo(raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) {
    return null;
  }
  if (!REPO_PATTERN.test(value) || Buffer.byteLength(value, "utf8") > MAX_REPO_BYTES) {
    throw new Error(`PROVENANCE_REPO must be owner/repo (<= ${MAX_REPO_BYTES} bytes), got ${JSON.stringify(value)}`);
  }
  return value;
}

function parseReleaseVersion(raw) {
  const value = typeof raw === "string" ? raw.trim().replace(/^v/, "") : "";
  if (!value) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]+$/.test(value)) {
    throw new Error(`RELEASE_VERSION contains unsafe characters: ${JSON.stringify(value)}`);
  }
  return value;
}

function buildBundleUrl(repo, version, assetName) {
  const url = `https://github.com/${repo}/releases/download/v${version}/${assetName}.cosign.bundle`;
  if (Buffer.byteLength(url, "utf8") > MAX_BUNDLE_BYTES) {
    throw new Error(`ProvenanceBundle URL exceeds ${MAX_BUNDLE_BYTES} bytes: ${url}`);
  }
  return url;
}

function provenanceClaimsFromEnv(env, assetName) {
  const repo = parseProvenanceRepo(env.PROVENANCE_REPO);
  if (!repo) {
    return null;
  }
  const version = parseReleaseVersion(env.RELEASE_VERSION);
  const claims = {
    CompanyName: repo,
    ProvenanceRepo: repo,
  };
  if (version && assetName) {
    claims.ProvenanceBundle = buildBundleUrl(repo, version, assetName);
  }
  return claims;
}

function embedClaimsInPe(exePath, claims) {
  const executable = NtExecutable.from(fs.readFileSync(exePath));
  const resources = NtExecutableResource.from(executable);
  const [versionInfo] = Resource.VersionInfo.fromEntries(resources.entries);
  if (!versionInfo) {
    throw new Error(`${exePath} has no VS_VERSIONINFO resource`);
  }
  const [language] = versionInfo.getAllLanguagesForStringValues();
  if (!language) {
    throw new Error(`${exePath} has no VS_VERSIONINFO string table language`);
  }
  versionInfo.setStringValues(language, claims);
  versionInfo.outputToResourceEntries(resources.entries);
  resources.outputResource(executable);
  fs.writeFileSync(exePath, Buffer.from(executable.generate()));
}

function appendNsisVersionKeys(commands, env, localeId = "1033") {
  if (!Array.isArray(commands?.VIAddVersionKey) || typeof commands.OutFile !== "string") {
    return false;
  }
  const assetName = path.basename(commands.OutFile.replace(/^"|"$/g, ""));
  const claims = provenanceClaimsFromEnv(env, assetName);
  if (!claims) {
    return false;
  }
  for (const [key, value] of Object.entries(claims)) {
    commands.VIAddVersionKey.push(`/LANG=${localeId} ${key} "${value}"`);
  }
  return true;
}

module.exports = {
  appendNsisVersionKeys,
  buildBundleUrl,
  embedClaimsInPe,
  parseProvenanceRepo,
  parseReleaseVersion,
  provenanceClaimsFromEnv,
};
